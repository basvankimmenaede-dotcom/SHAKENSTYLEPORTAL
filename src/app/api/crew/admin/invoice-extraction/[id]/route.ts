import {NextRequest,NextResponse} from 'next/server';
import {createHash} from 'node:crypto';
import {createClient} from '@/lib/supabase/server';
import {createAdminClient} from '@/lib/supabase/admin';
import {getUserPermissionLevel,permissionAtLeast} from '@/lib/auth';
import {processInvoiceMessage} from '@/lib/invoice-pdf-extraction';
import {INVOICE_SUPPLIER_CATEGORIES} from '@/lib/invoice-suppliers';
import {ensureInvoiceProjects} from '@/lib/invoice-project-directory';
import {resolveOfficeCategory} from '@/lib/invoice-office-server';
import {auditInvoiceText} from '@/lib/invoice-line-audit';
import {loadInvoiceHistory} from '@/lib/invoice-history-server';
import {historyWarning,historyInvoiceUrl} from '@/lib/invoice-history';
import {archiveInvoiceEmailWhenReviewed} from '@/lib/invoice-attachment-review';

export const runtime='nodejs';
export const maxDuration=60;
const UUID=/^[0-9a-f]{8}-[0-9a-f-]{27}$/i;
async function authorization(req:NextRequest){
 const origin=req.headers.get('origin'),host=req.headers.get('host');
 if(!origin||!host||new URL(origin).host!==host||new URL(origin).protocol!=='https:')return false;
 const client=await createClient();
 const {data:{user}}=await client.auth.getUser();
 if(!user)return false;
 const {data:profile}=await client.from('profiles').select('role').eq('id',user.id).maybeSingle();
 const permission=await getUserPermissionLevel(client,user.id,'billing');
 return profile?.role==='admin'||permissionAtLeast(permission,'manage')?user.id:false;
}
export async function POST(request:NextRequest,{params}:{params:Promise<{id:string}>}){
 const actor=await authorization(request);
 if(!actor)return NextResponse.json({error:'Geen toestemming.'},{status:403});
 const {id}=await params;
 if(!UUID.test(id))return NextResponse.json({error:'Ongeldige e-mail.'},{status:400});
 const body=await request.json().catch(()=>null);
 const action=body?.action;
 const admin=createAdminClient();
 if(action==='reject_attachment'){
  const index=Number(body?.attachmentIndex);
  const reason=typeof body?.reason==='string'?body.reason.trim():'';
  if(!Number.isInteger(index)||index<0||index>9||reason.length>1500)
   return NextResponse.json({error:'Ongeldige bijlage of afkeuringsreden.'},{status:400});
  const {data:message,error:messageError}=await admin.from('invoice_inbox_messages')
   .select('attachments,archived_at').eq('id',id).maybeSingle();
  if(messageError||!message)return NextResponse.json({error:'E-mail niet gevonden.'},{status:404});
  if(message.archived_at)return NextResponse.json({error:'Deze e-mail is al afgehandeld.'},{status:409});
  const attachment=Array.isArray(message.attachments)?message.attachments[index]:null;
  if(!attachment?.path?.startsWith('incoming/'+id+'/')||!attachment.path.endsWith('.pdf'))
   return NextResponse.json({error:'PDF-bijlage niet gevonden.'},{status:404});
  // Insert a placeholder only if recognition has not started yet; never overwrite existing fields.
  const {error:prepareError}=await admin.from('invoice_pdf_extractions').upsert({
   message_id:id,attachment_index:index,filename:String(attachment.filename||'Factuur.pdf').slice(0,180),
   storage_path:attachment.path,processing_provider:'manual',status:'needs_review',project_numbers:[],project_lines:[]
  },{onConflict:'message_id,attachment_index',ignoreDuplicates:true});
  if(prepareError)return NextResponse.json({error:'Bijlage kon niet worden geregistreerd.'},{status:500});
  const {data:e,error:eError}=await admin.from('invoice_pdf_extractions')
   .select('id,status,linked_invoice_id').eq('message_id',id).eq('attachment_index',index).maybeSingle();
  if(eError||!e)return NextResponse.json({error:'PDF-bijlage niet gevonden.'},{status:404});
  if(e.status==='linked'||e.linked_invoice_id)return NextResponse.json({error:'Deze factuur is al gekoppeld; keur hem af bij Goedkeuren.'},{status:409});
  const {error:rejectError}=await admin.from('invoice_attachment_reviews').insert({
   extraction_id:e.id,message_id:id,attachment_index:index,classification:'rejected',
   billing_status:'not_bill',note:reason||null,reviewed_by:actor
  });
  if(rejectError)return NextResponse.json({error:rejectError.code==='23505'?'Deze bijlage is al afgehandeld.':'Afkeuren mislukt.'},{status:rejectError.code==='23505'?409:500});
  try{await archiveInvoiceEmailWhenReviewed(id);}catch(e){console.error('Archive after rejection failed',e);}
  return NextResponse.json({ok:true,message:'Factuur afgekeurd. De originele PDF is bewaard in het archief; er is geen e-mail verstuurd.'});
 }
 if(action==='prepare'){
  const index=Number(body?.attachmentIndex);
  if(!Number.isInteger(index)||index<0||index>9)
   return NextResponse.json({error:'Ongeldige bijlage.'},{status:400});
  const {data:message,error:messageError}=await admin.from('invoice_inbox_messages')
   .select('attachments').eq('id',id).maybeSingle();
  if(messageError||!message)return NextResponse.json({error:'E-mail niet gevonden.'},{status:404});
  const attachments=Array.isArray(message.attachments)?message.attachments as {path?:string;filename?:string;size?:number}[]:[];
  const attachment=attachments[index];
  if(!attachment?.path?.startsWith('incoming/'+id+'/')||!attachment.path.endsWith('.pdf'))
   return NextResponse.json({error:'PDF-bijlage niet gevonden.'},{status:404});
  const {data:existing}=await admin.from('invoice_pdf_extractions')
   .select('id,status').eq('message_id',id).eq('attachment_index',index).maybeSingle();
  if(existing?.status==='linked')return NextResponse.json({error:'Deze factuur is al gekoppeld.'},{status:409});
  if(existing){
   const {data:review}=await admin.from('invoice_attachment_reviews').select('id').eq('extraction_id',existing.id).maybeSingle();
   if(review)return NextResponse.json({error:'Deze bijlage is al als bonnetje of bewijsstuk afgehandeld.'},{status:409});
  }
  if(existing&&existing.status!=='failed')
   return NextResponse.json({ok:true,message:'Deze PDF kan al handmatig worden beoordeeld.'});
  const payload={
   message_id:id,attachment_index:index,filename:String(attachment.filename||'Factuur.pdf').slice(0,180),
   storage_path:attachment.path,processing_provider:'manual',status:'needs_review',
   extraction_notes:'Handmatig ingevoerd; vergelijk de gegevens met het originele PDF-bestand.',
   project_numbers:[],project_lines:[],
   match_strength:'none',match_reason:'Handmatige koppeling: selecteer een bartender.'
  };
  const {error}=await admin.from('invoice_pdf_extractions').upsert(payload,{onConflict:'message_id,attachment_index'});
  if(error)return NextResponse.json({error:'Handmatig beoordelen kon niet worden gestart.'},{status:500});
  return NextResponse.json({ok:true,message:'Handmatige controle geopend. Bekijk de PDF en vul de factuurgegevens in.'});
 }
 if(action==='extract'){
  try{
   const result=await processInvoiceMessage(id,{force:true});
   return NextResponse.json({ok:true,message:result.failed?'Deze PDF kon niet automatisch worden herkend. Bekijk het foutbericht en vul de gegevens eventueel handmatig in.':
    result.processed?'PDF automatisch herkend. Controleer het origineel en bevestig de bartender.':'Deze PDF is al verwerkt.'});
  }catch(e){
   console.error('Manual invoice extraction failed',e instanceof Error?e.message:'unknown');
   return NextResponse.json({error:e instanceof Error?e.message:'PDF-verwerking mislukt. Controleer het bericht.'},{status:503});
  }
 }
 if(action==='link'){
  const extractionId=typeof body.extractionId==='string'?body.extractionId:'';
  const memberId=typeof body.memberId==='string'?body.memberId:'';
  const supplierId=typeof body.supplierId==='string'?body.supplierId:'';
  const partyType=body.partyType==='supplier'?'supplier':'crew';
  const costCategory=typeof body.costCategory==='string'?body.costCategory:'overig';
  const invoiceNumber=typeof body.invoiceNumber==='string'?body.invoiceNumber.trim():'';
  const invoiceDate=typeof body.invoiceDate==='string'?body.invoiceDate.trim():'';
  const amount=typeof body.totalAmount==='number'?body.totalAmount:Number(body.totalAmount);
  if(!UUID.test(extractionId)||
   (partyType==='crew'&&!UUID.test(memberId))||
   (partyType==='supplier'&&(!UUID.test(supplierId)||!INVOICE_SUPPLIER_CATEGORIES.includes(costCategory as typeof INVOICE_SUPPLIER_CATEGORIES[number])))||
   !/^[A-Za-z0-9][A-Za-z0-9_/.-]{0,63}$/.test(invoiceNumber))
   return NextResponse.json({error:'Kies een geldige bartender of leverancier en controleer het factuurnummer en de kostensoort.'}, {status:400});
  if(!Number.isFinite(amount)||amount<0||amount>99999999)return NextResponse.json({error:'Controleer het totaalbedrag.'},{status:400});
  if(invoiceDate&&(!/^20\d{2}-\d{2}-\d{2}$/.test(invoiceDate)||Number.isNaN(Date.parse(invoiceDate))))
   return NextResponse.json({error:'Controleer de factuurdatum.'},{status:400});
  const numberInput=Array.isArray(body.projectNumbers)?body.projectNumbers:[];
  const selectedNumbers:string[]=[...new Set<string>((numberInput as unknown[]).map(x=>String(x||'').trim()))];
  if(selectedNumbers.length>15||selectedNumbers.some(n=>!/^[0-9]{4,8}$/.test(n)))
   return NextResponse.json({error:'Controleer de projectnummers. Gebruik maximaal 15 echte Rentman-projectnummers.'},{status:400});
  type ProjectLineInput={project_number?:unknown;work_hours?:unknown;hourly_rate?:unknown;travel_hours?:unknown;expenses_amount?:unknown};
  const rawProjectLines=Array.isArray(body.projectLines)?body.projectLines as ProjectLineInput[]:[];
  if(rawProjectLines.length>15)return NextResponse.json({error:'Te veel projectregels.'},{status:400});
  const numeric=(value:unknown)=>{
   if(value===null||value===undefined||value==='')return null;
   const number=Number(value);
   return Number.isFinite(number)&&number>=0&&number<=100000?Math.round(number*100)/100:NaN;
  };
  const chosenLines=selectedNumbers.map(n=>{
   const line=rawProjectLines.find(x=>x.project_number===n);
   const worked=numeric(line?.work_hours),rate=numeric(line?.hourly_rate),travel=numeric(line?.travel_hours),expenses=numeric(line?.expenses_amount);
   return {project_number:n,work_hours:worked,hourly_rate:rate,travel_hours:travel,expenses_amount:expenses,source:'manual',evidence:null};
  });
  if(chosenLines.some(line=>[line.work_hours,line.hourly_rate,line.travel_hours,line.expenses_amount].some(v=>typeof v==='number'&&!Number.isFinite(v)))||chosenLines.some(line=>line.hourly_rate!==null&&line.hourly_rate>999))
   return NextResponse.json({error:'Controleer de opgegeven projecturen en onkosten.'},{status:400});
  const [{data:extraction},{data:member},{data:supplier}]=await Promise.all([
   admin.from('invoice_pdf_extractions').select('id,message_id,storage_path,status,linked_invoice_id,text_preview').eq('id',extractionId).eq('message_id',id).maybeSingle(),
   partyType==='crew'?admin.from('crew_portal_members').select('id,portal_deleted').eq('id',memberId).maybeSingle():Promise.resolve({data:null}),
   partyType==='supplier'?admin.from('invoice_suppliers').select('id,active').eq('id',supplierId).maybeSingle():Promise.resolve({data:null})
  ]);
  if(!extraction||extraction.status==='linked'||extraction.linked_invoice_id)
   return NextResponse.json({error:'Deze bijlage is al gekoppeld of niet gevonden.'},{status:409});
  const {data:review}=await admin.from('invoice_attachment_reviews').select('id').eq('extraction_id',extractionId).maybeSingle();
  if(review)return NextResponse.json({error:'Deze bijlage is al afgehandeld of afgekeurd. Controleer het archief.'},{status:409});
  // An inactive Rentman planning status must not block accounting for historical or outstanding work.
  // A deleted portal crew profile is not available for new links.
  if(partyType==='crew'&&(!member||member.portal_deleted))
   return NextResponse.json({error:'Dit crewprofiel bestaat niet meer of is verwijderd.'},{status:409});
  if(partyType==='supplier'&&(!supplier||!supplier.active))
   return NextResponse.json({error:'De leverancier is niet actief of bestaat niet meer.'},{status:409});
  if(!extraction.storage_path.startsWith('incoming/'+id+'/'))
   return NextResponse.json({error:'Ongeldige bestandslocatie.'},{status:400});
  // Number uniqueness still protects against paying the same invoice twice.
  // Project/amount matches are warnings; do not reject legitimate partial invoices.
  let history;
  try{history=await loadInvoiceHistory(admin,{crew_member_id:partyType==='crew'?memberId:null,supplier_id:partyType==='supplier'?supplierId:null,invoice_number:invoiceNumber,total_amount:amount,project_numbers:selectedNumbers});}
  catch{return NextResponse.json({error:'De controle op eerdere facturen is tijdelijk niet beschikbaar.'},{status:503});}
  const sameNumbers=history.filter(m=>m.sameNumber);
  const duplicate=sameNumbers.find(m=>!m.canReplace)||sameNumbers[0];
  const replacement=sameNumbers.length>0&&sameNumbers.every(m=>m.canReplace)&&body.replaceRejected===true;
  if(duplicate&&!replacement)return NextResponse.json({error:'Factuur '+duplicate.invoiceNumber+' is al geregistreerd voor deze afzender ('+duplicate.status+'). '+(sameNumbers.every(m=>m.canReplace)?'Bevestig expliciet dat dit een gecorrigeerde PDF is.':'Bekijk de bestaande factuur; een actief of doorgestuurd nummer mag niet nogmaals worden geregistreerd.'),existingInvoiceUrl:historyInvoiceUrl(duplicate)},{status:409});
  // Compare exact PDF bytes for matching historical invoices, including re-uploaded corrections.
  const candidates=history.map(m=>m.id);
  if(candidates.length){
   const {data:currentFile,error:currentFileError}=await admin.storage.from('incoming-invoices').download(extraction.storage_path);
   if(currentFileError||!currentFile)return NextResponse.json({error:'Originele PDF kon niet worden gecontroleerd.'},{status:503});
   const hash=createHash('sha256').update(Buffer.from(await currentFile.arrayBuffer())).digest('hex');
   for(let i=0;i<candidates.length;i+=50){
    const {data:previous,error:previousError}=await admin.from('crew_invoices').select('id,document_path,status').in('id',candidates.slice(i,i+50));
    if(previousError)return NextResponse.json({error:'Eerdere PDF-verwijzingen konden niet worden gecontroleerd.'},{status:503});
    for(const row of previous||[]){
     if(!row.document_path)continue;
     const {data:oldFile,error:oldError}=await admin.storage.from('incoming-invoices').download(row.document_path);
     if(oldError||!oldFile){if(sameNumbers.some(m=>m.id===row.id))return NextResponse.json({error:'Eerdere PDF kon niet worden gecontroleerd. Bekijk de historie voordat je de correctie koppelt.',existingInvoiceUrl:historyInvoiceUrl(row)},{status:503});continue;}
     if(createHash('sha256').update(Buffer.from(await oldFile.arrayBuffer())).digest('hex')===hash)return NextResponse.json({error:'Dit PDF-bestand is exact hetzelfde als een eerder geregistreerde factuur. Bekijk de eerdere factuur; registreer een daadwerkelijk gewijzigde PDF voor een correctie.',existingInvoiceUrl:historyInvoiceUrl(row)},{status:409});
    }
   }
  }
  if(!await ensureInvoiceProjects(selectedNumbers))return NextResponse.json({error:'Niet alle projectnummers zijn bevestigd in Rentman. Controleer ze of laat ze voorlopig leeg.'},{status:400});
  const officeCategory=partyType==='supplier'?await resolveOfficeCategory(admin,body.categoryCode,costCategory):null;
  if(partyType==='supplier'&&!officeCategory)return NextResponse.json({error:'Kies een actieve kostencategorie.'},{status:400});
  const amounts=auditInvoiceText(String(extraction.text_preview||''),selectedNumbers,amount);
  const verified=amounts.verifiedTotal&&amounts.gross!==null&&amounts.net!==null&&amounts.vat!==null&&Math.abs(amounts.gross-amount)<=0.01&&Math.abs(amounts.net+amounts.vat-amount)<=0.01;
  const {data:invoice,error:insertError}=await admin.from('crew_invoices').insert({
   crew_member_id:partyType==='crew'?memberId:null,
   supplier_id:partyType==='supplier'?supplierId:null,
   cost_category:officeCategory?.legacy_code||null,category_code:officeCategory?.code||null,
   project_scope:selectedNumbers.length?'project':partyType==='supplier'&&body.projectScope==='general'?'general':'pending',
   net_amount:verified?amounts.net:null,vat_amount:verified?amounts.vat:null,amounts_source:verified?'verified_pdf':null,
   invoice_number:invoiceNumber,invoice_date:invoiceDate||null,
   total_amount:amount,status:'received',document_path:extraction.storage_path,
   project_numbers:selectedNumbers,project_lines:partyType==='crew'?chosenLines:[]
  }).select('id').single();
  if(insertError||!invoice){
   if(insertError?.code==='23505')return NextResponse.json({error:'Dubbele factuur: dezelfde PDF of een actief factuurnummer is al bij deze afzender geregistreerd.'},{status:409});
   console.error('Invoice link failed',insertError?.message||'unknown');
   return NextResponse.json({error:'Koppelen mislukt. Controleer de factuurgegevens en probeer opnieuw.'},{status:409});
  }
  const {error:updateError}=await admin.from('invoice_pdf_extractions')
   .update({status:'linked',linked_invoice_id:invoice.id,reviewed_at:new Date().toISOString(),
    project_numbers:selectedNumbers,project_lines:partyType==='crew'?chosenLines:[]})
   .eq('id',extractionId).neq('status','linked');
  if(updateError)console.error('PDF linked but extraction update failed',updateError.message);
  if(replacement){const {error:auditError}=await admin.from('invoice_approval_audit').insert({invoice_id:invoice.id,actor_id:actor,action:'project_review_updated',description:'Nieuwe versie van afgekeurde factuur '+invoiceNumber+' geregistreerd. Eerdere versies: '+sameNumbers.map(m=>m.id).join(', ')+'. Originele versies blijven in het archief.'});if(auditError)console.error('Correction history audit failed',auditError.message);}
  // Close multi-PDF email only after each attachment is linked or reviewed separately.
  await admin.from('invoice_inbox_messages').update({linked_invoice_id:invoice.id})
   .eq('id',id).is('linked_invoice_id',null);
  try{await archiveInvoiceEmailWhenReviewed(id);}
  catch(error){console.error('Invoice email archive check unavailable',error);}
  return NextResponse.json({ok:true,message:partyType==='crew'?
   'Bartenderfactuur gekoppeld.'+(history.length?' Let op: '+history.map(historyWarning).join(' | '):' De shiftrapportvergelijking verschijnt in het controleoverzicht.'):
   'Leveranciersfactuur gekoppeld. De controle en dubbele goedkeuring verschijnen in het overzicht.'});
 }
 if(action==='archive'||action==='restore'){
   const {data:message,error:loadError}=await admin.from('invoice_inbox_messages').select('id,archived_at')
    .eq('id',id).maybeSingle();
   if(loadError)return NextResponse.json({error:'E-mail kon niet worden opgehaald.'},{status:500});
   if(!message)return NextResponse.json({error:'E-mail niet gevonden.'},{status:404});
   if(action==='archive'){
    const reason=typeof body.reason==='string'?body.reason.trim():'';
    if(reason.length<5||reason.length>250)return NextResponse.json({error:'Geef een korte archiefreden op.'},{status:400});
    if(message.archived_at)return NextResponse.json({error:'Deze e-mail staat al in het archief. Vernieuw het overzicht.'},{status:409});
    const {data:updated,error}=await admin.from('invoice_inbox_messages').update({
     archived_at:new Date().toISOString(),archive_reason:reason
    }).eq('id',id).is('archived_at',null).select('id').maybeSingle();
    if(error){
     console.error('Invoice email archive update failed',error.message);
     return NextResponse.json({error:'Archiveren is mislukt. Probeer opnieuw.'},{status:500});
    }
    if(!updated)return NextResponse.json({error:'Deze e-mail is ondertussen gewijzigd. Vernieuw het overzicht.'},{status:409});
    return NextResponse.json({ok:true,message:'E-mail naar het archief verplaatst. PDF blijft bewaard.'});
   }
   const {error}=await admin.from('invoice_inbox_messages')
    .update({archived_at:null,archive_reason:null,archived_by:null}).eq('id',id);
   if(error)return NextResponse.json({error:'Herstellen is mislukt.'},{status:500});
   return NextResponse.json({ok:true,message:'E-mail staat weer in de werkvoorraad.'});
 }
 return NextResponse.json({error:'Ongeldige actie.'},{status:400});
}

