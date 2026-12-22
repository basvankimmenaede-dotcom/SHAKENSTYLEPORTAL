import 'server-only';
import {createAdminClient} from '@/lib/supabase/admin';
import {readInvoicePdfDocument,recognizeInvoiceText} from '@/lib/local-invoice-reader';
import {recognizeCrewInvoiceProjects} from '@/lib/invoice-project-directory';
import {findCrewInvoiceMatch} from '@/lib/crew-invoice-matching';
import {recognizeReceiptText} from '@/lib/receipt-recognition';
import {auditInvoiceText} from '@/lib/invoice-line-audit';
import {priorApprovedIdentities,priorConfirmedIdentities,historicalMatches,plannedCrewIds,suggestUnnumberedProject} from '@/lib/invoice-context';

type Attachment={path:string;filename:string;size:number};
type RecognitionOptions={force?:boolean;upgrade?:boolean};
const RECOGNITION_VERSION='local-v5';

/**
 * SHAKENSTYLE recognition: entirely local PDF processing, existing planning, approved invoice history and independent audit. No external AI API.
 * Every result needs staff review. Historical linked invoices cannot be overwritten.
 */
export async function processInvoiceMessage(messageId:string,options:RecognitionOptions={}){
 const admin=createAdminClient();
 const {data:message,error:msgError}=await admin.from('invoice_inbox_messages')
  .select('id,status,attachments,sender').eq('id',messageId).maybeSingle();
 if(msgError||!message)throw new Error('E-mail niet gevonden.');
 const attachments=(Array.isArray(message.attachments)?message.attachments:[]) as Attachment[];
 if(!attachments.length)return {processed:0,failed:0,skipped:0};
 const {data:members,error:membersError}=await admin.from('crew_portal_members')
  .select('id,full_name,email,rentman_email,login_email_override,invoice_email,company_name,company_alias,rentman_crew_id').eq('portal_deleted',false);
 if(membersError)throw new Error('Crewleden konden niet worden geladen.');
 const [history,confirmed]=await Promise.all([priorApprovedIdentities(admin),priorConfirmedIdentities(admin)]);
 const senderEmail=String(message.sender||'').match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0]||null;
 const {data:reviewed}=await admin.from('invoice_attachment_reviews').select('attachment_index').eq('message_id',messageId);
 const reviewedIndexes=new Set((reviewed||[]).map(item=>item.attachment_index));
 let processed=0,failed=0,skipped=0;
 for(const [i,attachment] of attachments.slice(0,10).entries()){
  if(!attachment.path?.startsWith('incoming/'+messageId+'/')||!attachment.path.endsWith('.pdf'))continue;
  if(reviewedIndexes.has(i)){skipped++;continue;}
  const {data:existing,error:lookupError}=await admin.from('invoice_pdf_extractions')
   .select('id,status,linked_invoice_id,processing_provider,ai_fields,reviewed_at,processed_at').eq('message_id',messageId).eq('attachment_index',i).maybeSingle();
  if(lookupError)throw new Error('Factuurverwerking kon niet worden gecontroleerd.');
  const upgrade=options.upgrade&&existing&&['needs_review','failed'].includes(existing.status)&&(existing.processing_provider==='pdf_text'||(existing.processing_provider==='manual'&&!existing.processed_at))&&!existing.reviewed_at&&existing.ai_fields?.recognition_version?.value!==RECOGNITION_VERSION;
  if(existing?.status==='linked'||existing?.linked_invoice_id||existing&&!options.force&&!upgrade){skipped++;continue;}
  const base={
   message_id:messageId,attachment_index:i,
   filename:String(attachment.filename||'Factuur.pdf').slice(0,180),
   storage_path:attachment.path,processed_at:new Date().toISOString()
  };
  try{
   if(!attachment.size||attachment.size>15*1024*1024)throw new Error('PDF is leeg of groter dan 15 MB.');
   const {data:blob,error:downloadError}=await admin.storage.from('incoming-invoices').download(attachment.path);
   if(downloadError||!blob)throw new Error('PDF kon niet worden geladen.');
   const document=await readInvoicePdfDocument(Buffer.from(await blob.arrayBuffer()));
   const text=document.text;
   const fields=recognizeInvoiceText(text,base.filename);
   const receipt=recognizeReceiptText(text);
   const likelyShop=receipt.supplierName&&/^(Lidl|Albert Heijn|Jumbo|Aldi|PLUS|HEMA|Kruidvat|Etos|Hanos|Makro|Dirk|Hoogvliet)$/.test(receipt.supplierName);
   const projects=await recognizeCrewInvoiceProjects(text,base.filename);
   const planned=likelyShop?[]:await plannedCrewIds(admin,projects.numbers,members||[]);
   const financialAudit=auditInvoiceText(text,projects.numbers);
   const auditedGross=financialAudit.verifiedTotal?financialAudit.gross:null;
   const finalAmount=likelyShop?(receipt.total??fields.total_amount):(auditedGross??fields.total_amount);
   const correctedAmount=auditedGross!==null&&fields.total_amount!==null
    &&Math.abs(auditedGross-fields.total_amount)>0.02;
   const match=findCrewInvoiceMatch({
    supplierName:fields.supplier_name,supplierEmail:fields.supplier_email,
    detectedEmails:fields.detected_emails,documentText:fields.raw_text,
    senderEmail,historicalMemberIds:historicalMatches(text,history),confirmedMemberIds:historicalMatches(text,confirmed),plannedMemberIds:planned
   },members||[]);
   const workRows=financialAudit.lines.filter(row=>row.kind==='hours');
   const knownMember=members?.find(m=>m.id===match.suggestedCrewMemberId);
   const suggestedProject=!likelyShop&&document.method==='pdf_text'&&!projects.numbers.length&&workRows.length===1&&workRows[0].verified&&knownMember&&match.strength!=='none'&&match.strength!=='ambiguous'?await suggestUnnumberedProject(admin,knownMember.rentman_crew_id,workRows[0].source):null;
   const notes=[
    suggestedProject?'Projectvoorstel uit Rentman: #'+suggestedProject.number+' · '+suggestedProject.name+'. Datum, locatie en persoonlijke planning komen overeen; bevestig het projectnummer zelf.':null,
    likelyShop?'Mogelijke kassabon van '+receipt.supplierName+'. Kies eventueel Bonnetje / projectkosten in plaats van een nieuwe factuur.':null,
    !fields.invoice_number?'Factuurnummer niet gevonden.':null,
    !fields.invoice_date?'Factuurdatum controleren.':null,
    finalAmount===null?'Totaalbedrag controleren.':null,
    correctedAmount?'Oorspronkelijke bedragherkenning wijkt af; factuurregels en btw zijn rekenkundig geverifieerd.':null,
    ...financialAudit.warnings,...projects.notes,
    document.method==='local_ocr'?'Lokale OCR (beeldherkenning); controleer alle velden met het origineel.':'Lokale PDF-herkenning; controleer de velden met het origineel.',
    match.strength!=='strong'?match.reason:null
   ].filter(Boolean).join(' ');
   const {error}=await admin.from('invoice_pdf_extractions').upsert({
    ...base,processing_provider:'pdf_text',
    invoice_number:fields.invoice_number,invoice_date:fields.invoice_date||receipt.date,
    total_amount:finalAmount,
    supplier_name:likelyShop?receipt.supplierName:fields.supplier_name,
    detected_emails:fields.detected_emails,ai_fields:{...fields.ai_fields,
     ...(auditedGross!==null&&!likelyShop?{total_amount:{value:String(auditedGross),confidence:0.98}}:{}),
     ...(suggestedProject?{suggested_project:{value:suggestedProject.number,confidence:null}}:{}),recognition_method:{value:document.method,confidence:null},recognition_version:{value:RECOGNITION_VERSION,confidence:null}},
    ai_confidence:null,text_preview:text.slice(0,12000),
    project_numbers:projects.numbers,project_lines:projects.lines,
    status:'needs_review',suggested_crew_member_id:match.suggestedCrewMemberId,
    match_strength:match.strength,match_reason:match.reason,extraction_notes:notes
   },{onConflict:'message_id,attachment_index'});
   if(error)throw new Error('Herkenningsresultaat kon niet worden opgeslagen: '+error.message);
   processed++;
  }catch(error){
   const reason=error instanceof Error?error.message:'Onbekende verwerkingsfout';
   console.error('SHAKENSTYLE invoice extraction failed',reason.slice(0,230));
   if(upgrade&&existing){
    const {error:refreshError}=await admin.from('invoice_pdf_extractions').update({ai_fields:{...existing.ai_fields,recognition_version:{value:RECOGNITION_VERSION,confidence:null}},extraction_notes:('Automatische hercontrole kon niet worden voltooid; eerdere gegevens behouden. '+reason).slice(0,350)}).eq('id',existing.id).eq('status',existing.status).is('reviewed_at',null).is('linked_invoice_id',null);
    if(refreshError)console.error('Invoice refresh note could not be saved',refreshError.message);
    failed++;continue;
   }
   const {error:recordError}=await admin.from('invoice_pdf_extractions').upsert({
    ...base,processing_provider:'pdf_text',status:'failed',
    ai_fields:{recognition_version:{value:RECOGNITION_VERSION,confidence:null}},extraction_notes:reason.slice(0,350)
   },{onConflict:'message_id,attachment_index'});
   if(recordError)console.error('Invoice failure could not be saved',recordError.message);
   failed++;
  }
 }
 return {processed,failed,skipped};
}
export async function processPendingInvoicePdfs(limit=2){
 const admin=createAdminClient();
 const {data:messages,error}=await admin.from('invoice_inbox_messages')
  .select('id,attachments').eq('status','received').is('archived_at',null)
  .order('received_by_portal_at',{ascending:true}).limit(75);
 if(error)throw new Error('De inkomende mailbox kon niet worden gelezen.');
 let done=0;
 for(const message of messages||[]){
  if(done>=limit)break;
  const attachments=(Array.isArray(message.attachments)?message.attachments:[]) as Attachment[];
  if(!attachments.length)continue;
  const {data:extractions,error:lookupError}=await admin.from('invoice_pdf_extractions')
   .select('attachment_index,status,processing_provider,ai_fields,linked_invoice_id,reviewed_at,processed_at').eq('message_id',message.id);
  if(lookupError)throw new Error('PDF-controle is niet beschikbaar.');
  const {data:reviews,error:reviewError}=await admin.from('invoice_attachment_reviews').select('attachment_index').eq('message_id',message.id);
  if(reviewError)throw new Error('Bijlagencontrole is niet beschikbaar.');
  const handled=new Set((reviews||[]).map(r=>r.attachment_index));
  const indexes=new Set([...(extractions||[]).map(e=>e.attachment_index),...handled]);
  const missing=attachments.slice(0,10).some((a,i)=>a.path?.endsWith('.pdf')&&!indexes.has(i));
  const stale=(extractions||[]).some(e=>!handled.has(e.attachment_index)&&['needs_review','failed'].includes(e.status)&&(e.processing_provider==='pdf_text'||(e.processing_provider==='manual'&&!e.processed_at))&&!e.linked_invoice_id&&!e.reviewed_at&&e.ai_fields?.recognition_version?.value!==RECOGNITION_VERSION);
  if(!missing&&!stale)continue;
  await processInvoiceMessage(message.id,{upgrade:true});
  done++;
 }
 return done;
}

