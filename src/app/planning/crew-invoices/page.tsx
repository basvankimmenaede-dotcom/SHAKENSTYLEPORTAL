import Link from 'next/link';
import './invoice-office.css';
import {loadInvoiceHistoryBatch} from '@/lib/invoice-history-server';
import {requireModulePermission,permissionAtLeast} from '@/lib/auth';
import {createAdminClient} from '@/lib/supabase/admin';
import CrewInvoiceAdminList from '@/components/CrewInvoiceAdminList';
import InvoiceInboxReview from '@/components/InvoiceInboxReview';
import InvoiceOfficeTabs,{type InvoiceTab} from '@/components/InvoiceOfficeTabs';
import InvoiceArchiveList from '@/components/InvoiceArchiveList';
import {getInvoiceProcessingSettings,listEligibleApprovers} from '@/lib/invoice-processing-settings';
import {findCrewInvoiceMatch} from '@/lib/crew-invoice-matching';
import {loadCrewInvoiceComparisons} from '@/lib/invoice-comparison-loader';
import InvoiceManualSupplierAdd from '@/components/InvoiceManualSupplierAdd';
import InvoiceInboxSync from '@/components/InvoiceInboxSync';
import {categoryLabel,type InvoiceSupplier} from '@/lib/invoice-suppliers';
import InvoiceOfficeV2Page from '@/components/InvoiceOfficeV2Page';
import {officeSuppliers,officeCategories} from '@/lib/invoice-office-server';
import {matchSupplier,readSupplierEvidence} from '@/lib/invoice-supplier-recognition';
import {auditInvoiceText,auditedProjectValues,statedProjectHours,type InvoiceLineAudit} from '@/lib/invoice-line-audit';
import type {InvoiceProjectLine} from '@/lib/invoice-project-recognition';
function auditedClaims(rows:unknown,audit:InvoiceLineAudit):InvoiceProjectLine[]{
 const base=(Array.isArray(rows)?rows:[]) as InvoiceProjectLine[];
 return base.map(line=>{
  const stated=statedProjectHours(audit,line.project_number);
  const result=auditedProjectValues(audit,line.project_number)||(stated?{...stated,expenses_amount:null}:null);
  return result?{
   ...line,work_hours:result.work_hours??line.work_hours,
   hourly_rate:result.hourly_rate??line.hourly_rate,
   expenses_amount:result.expenses_amount??line.expenses_amount
  }:line;
 });
}

export const dynamic='force-dynamic';
const PAGE_SIZE=25;
const INVOICE_FIELDS='id,crew_member_id,supplier_id,cost_category,category_code,project_scope,document_kind,net_amount,vat_amount,invoice_number,invoice_date,total_amount,status,correction_reason,created_at,updated_at,approved_first_by,approved_second_by,approval_policy_one,approval_policy_two,forward_to,forward_attempted_at,forwarded_at,forward_error,project_numbers,project_lines';
const REVIEW_FIELDS='id,message_id,attachment_index,filename,storage_path,status,invoice_number,invoice_date,total_amount,supplier_name,ai_fields,detected_emails,text_preview,processing_provider,processed_at,suggested_crew_member_id,match_strength,match_reason,extraction_notes,linked_invoice_id,project_numbers,project_lines';
type Query={view?:string;page?:string;inboxPage?:string;q?:string;invoice?:string;[key:string]:string|undefined};
function pager(view:string,page:number,count:number,other:string=''){
 const pages=Math.ceil(count/PAGE_SIZE);
 if(pages<2)return null;
 return <div className="invoicePageNav">
  <span>Pagina {page} van {pages}</span>
  {page>1&&<Link className="button secondary" href={'/planning/crew-invoices?view='+view+'&page='+(page-1)+other}>Vorige</Link>}
  {page<pages&&<Link className="button secondary" href={'/planning/crew-invoices?view='+view+'&page='+(page+1)+other}>Volgende</Link>}
 </div>;
}
export default async function CrewInvoiceOfficePage({searchParams}:{searchParams:Promise<Query>}){
 const session=await requireModulePermission('billing','view');
 const canManage=session.profile.role==='admin'||permissionAtLeast(session.permissionLevel,'manage');
 const query=await searchParams;
 const targetId=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(query.invoice||'')?query.invoice||'':'';
 let view:InvoiceTab=query.view==='archive'?'archive':query.view==='differences'?'differences':query.view==='approve'||targetId?'approve':'open';
 const page=Math.max(1,Math.min(200,Number.parseInt(query.page||'1',10)||1));
 const inboxPage=Math.max(1,Math.min(200,Number.parseInt(query.inboxPage||'1',10)||1));
 const search=(query.q||'').replace(/[^\p{L}\p{N}\s._-]/gu,'').trim().slice(0,65);
 const db=createAdminClient();
 if(targetId){const {data:target,error}=await db.from('crew_invoices').select('status').eq('id',targetId).maybeSingle();if(error)throw new Error('Factuurlink kon niet worden gecontroleerd.');if(target)view=['approved','rejected'].includes(target.status)?'archive':'approve';}
 if(query.view==='suppliers'||query.view==='settings'||view==='archive')return <InvoiceOfficeV2Page view={query.view==='suppliers'?'suppliers':query.view==='settings'?'settings':'archive'} query={query} canManage={canManage} isAdmin={session.profile.role==='admin'}/>;
 const [config,approvers,membersResult,allSuppliers,imapResult,openCount,archiveCount,inboxCount,categories,rejectedAttachments]=await Promise.all([
  getInvoiceProcessingSettings(),listEligibleApprovers(),
  db.from('crew_portal_members').select('id,full_name,email,rentman_email,login_email_override,company_name,company_alias,invoice_email,portal_deleted'),
  officeSuppliers(db),
  db.from('invoice_imap_settings').select('username,enabled,tested_at,last_sync_at,last_sync_result').eq('id',1).maybeSingle(),
  db.from('crew_invoices').select('id',{count:'exact',head:true}).in('status',['received','in_review','correction_sending','correction_needed']),
  db.from('crew_invoices').select('id',{count:'exact',head:true}).in('status',['approved','rejected']),
  db.from('invoice_inbox_messages').select('id',{count:'exact',head:true}).is('archived_at',null),officeCategories(db),db.from('invoice_attachment_reviews').select('id',{count:'exact',head:true}).eq('classification','rejected')
 ]);
 if(membersResult.error)throw new Error('Crewaccounts konden niet worden geladen.');
 const suppliers=allSuppliers.filter(s=>s.active!==false).map(s=>({id:s.id,company_name:s.company_name,contact_email:s.contact_email,default_cost_category:s.default_cost_category,default_category_code:s.default_category_code,active:s.active,aliases:s.aliases,kvk_number:s.kvk_number,vat_number:s.vat_number,invoice_email:s.invoice_email}));
 const supplierNames=new Map(allSuppliers.map(item=>[item.id,item.company_name]));
 const members=(membersResult.data||[]).filter(m=>!m.portal_deleted).map(m=>({
  id:m.id,full_name:m.full_name,company_name:m.company_name||null,
  company_alias:m.company_alias||null,invoice_email:m.invoice_email||null,
  email:m.email||null,rentman_email:m.rentman_email||null,login_email_override:m.login_email_override||null
 })).sort((a,b)=>a.full_name.localeCompare(b.full_name,'nl'));
 const names=new Map(members.map(m=>[m.id,m.full_name]));
 const matchingCrew=search?members.filter(m=>
  [m.full_name,m.company_name||'',m.company_alias||''].some(s=>s.toLowerCase().includes(search.toLowerCase()))).map(m=>m.id):[];
 const searchClauses=['invoice_number.ilike.%'+search+'%'];
 if(/^\d{4,8}$/.test(search))searchClauses.push('project_numbers.cs.{'+search+'}');
 const matchingSuppliers=allSuppliers.filter(s=>search&&[s.company_name,...(s.aliases||[]),s.kvk_number||'',s.vat_number||''].some(x=>x.toLowerCase().includes(search.toLowerCase()))).map(s=>s.id);
 if(matchingSuppliers.length)searchClauses.push('supplier_id.in.('+matchingSuppliers.join(',')+')');
 if(matchingCrew.length)searchClauses.push('crew_member_id.in.('+matchingCrew.join(',')+')');
 const searchClause=searchClauses.join(',');
 const invoiceQuery=(statuses:string[])=>{const q=db.from('crew_invoices').select(INVOICE_FIELDS,{count:'exact'}).in('status',statuses);return targetId?q.eq('id',targetId):search?q.or(searchClause):q;};
 let invoicesResult:{data:Record<string,unknown>[]|null;error:unknown;count:number|null};
 let inboxResult:{data:Record<string,unknown>[]|null;error:unknown;count:number|null}|null=null;
 let archivedEmailsResult:{data:Record<string,unknown>[]|null;error:unknown}|null=null;
 if((view as InvoiceTab)==='archive'){
  const results=await Promise.all([
   invoiceQuery(['approved','rejected']).order('updated_at',{ascending:false}).range((targetId?0:page-1)*PAGE_SIZE,(targetId?1:page)*PAGE_SIZE-1),
   targetId?Promise.resolve({data:[],error:null}):db.from('invoice_inbox_messages').select('id,subject,sender,received_at,archived_at,archive_reason')
    .not('archived_at','is',null).neq('archive_reason','linked').order('archived_at',{ascending:false}).range(0,24)
  ]);
  invoicesResult=results[0];archivedEmailsResult=results[1];
 }else if(view==='differences'){
  invoicesResult=await invoiceQuery(['received','in_review','correction_sending','correction_needed']).order('created_at',{ascending:false}).limit(300);
 }else if(view==='approve'){
  invoicesResult=await invoiceQuery(['received','in_review','correction_sending','correction_needed']).order('created_at',{ascending:false}).range((targetId?0:page-1)*PAGE_SIZE,(targetId?1:page)*PAGE_SIZE-1);
 }else{
  invoicesResult={data:[],error:null,count:0};
  let inbox=db.from('invoice_inbox_messages').select('id,sender,subject,received_at,status,attachments,error_message',{count:'exact'}).is('archived_at',null);
  if(search){
   const filters=['invoice_number.ilike.%'+search+'%','supplier_name.ilike.%'+search+'%','filename.ilike.%'+search+'%'];
   if(matchingCrew.length)filters.push('suggested_crew_member_id.in.('+matchingCrew.join(',')+')');
   if(/^\d{4,8}$/.test(search))filters.push('project_numbers.cs.{'+search+'}');
   const {data:matching,error:matchError}=await db.from('invoice_pdf_extractions').select('message_id').or(filters.join(',')).limit(1000);
   if(matchError)throw new Error('Zoeken in nieuwe facturen mislukt.');
   const ids=[...new Set((matching||[]).map(x=>x.message_id))];
   inbox=inbox.or(['sender.ilike.%'+search+'%','subject.ilike.%'+search+'%',...(ids.length?['id.in.('+ids.join(',')+')']:[])].join(','));
  }
  inboxResult=await inbox.order('received_by_portal_at',{ascending:false}).range((inboxPage-1)*PAGE_SIZE,inboxPage*PAGE_SIZE-1);
 }
 if(invoicesResult.error||inboxResult?.error||archivedEmailsResult?.error)
  throw new Error('Het factuuroverzicht kon niet volledig worden geladen.');
 type RawInvoice={
  id:string;crew_member_id:string|null;supplier_id:string|null;cost_category:string|null;category_code:string|null;project_scope:string|null;document_kind:string;net_amount:number|null;vat_amount:number|null;invoice_number:string;total_amount:number|null;status:string;
  correction_reason:string|null;invoice_date:string|null;created_at:string;updated_at:string;approved_first_by:string|null;approved_second_by:string|null;
  approval_policy_one:string|null;approval_policy_two:string|null;forward_to:string|null;
  forward_attempted_at:string|null;forwarded_at:string|null;forward_error:string|null;
  project_numbers:string[];project_lines:unknown;
 };
 const rawInvoices=(invoicesResult.data||[]) as RawInvoice[];
 const emailRows=(inboxResult?.data||[]) as {id:string;sender:string|null;subject:string|null;received_at:string|null;status:string;attachments:unknown;error_message:string|null}[];
 const invoiceIds=rawInvoices.map(i=>i.id);
 const emailIds=emailRows.map(m=>m.id);
 const [linkedPdfs,openPdfs,billingLinks,attachmentReviews]=await Promise.all([
  invoiceIds.length?db.from('invoice_pdf_extractions')
   .select('id,linked_invoice_id,text_preview,project_numbers,total_amount').in('linked_invoice_id',invoiceIds).limit(400):
   Promise.resolve({data:[],error:null}),
  emailIds.length?db.from('invoice_pdf_extractions').select(REVIEW_FIELDS)
   .in('message_id',emailIds).order('created_at',{ascending:false}).limit(300):
   Promise.resolve({data:[],error:null}),
  invoiceIds.length?db.from('billing_items').select('id,supplier_invoice_id')
   .in('supplier_invoice_id',invoiceIds):
   Promise.resolve({data:[],error:null}),
  emailIds.length?db.from('invoice_attachment_reviews')
   .select('id,extraction_id,message_id,attachment_index,classification,merchant,document_date,cost_amount,project_number,linked_invoice_id,note,billing_status')
   .in('message_id',emailIds).limit(300):
   Promise.resolve({data:[],error:null})
 ]);
 if(linkedPdfs.error||openPdfs.error||billingLinks.error||attachmentReviews.error)throw new Error('Factuurkoppelingen konden niet worden geladen.');
 const linkedMap=new Map((linkedPdfs.data||[]).map(e=>[e.linked_invoice_id,e.id]));
 // Historical invoice data is immutable; only present a read-only audit of the PDF.
 const linkedAudits=new Map((linkedPdfs.data||[]).map(e=>[e.linked_invoice_id,
  auditInvoiceText(String(e.text_preview||''),(e.project_numbers||[]) as string[],
   e.total_amount===null?null:Number(e.total_amount))]));
 const billingMap=new Map((billingLinks.data||[]).map(e=>[e.supplier_invoice_id,e.id]));
 // Audit current inbound PDFs in memory, without overwriting linked or manually
 // corrected historical invoices. Queries for proposed shifts stay batched.
 // Audit against the PDF itself. A wrong stored extraction amount must not
 // make correct, fully reconciled PDF lines appear as an arithmetic failure.
 const auditMap=new Map((openPdfs.data||[]).map(e=>[e.id,
  auditInvoiceText(String(e.text_preview||''),(e.project_numbers||[]) as string[],null)]));
 const effectiveMatches=new Map((openPdfs.data||[]).map(e=>{
  const fields=(e.ai_fields||{}) as Record<string,{value?:string}>;
  const fresh=findCrewInvoiceMatch({supplierName:e.supplier_name||null,supplierEmail:fields.supplier_email?.value||null,detectedEmails:e.detected_emails||[],documentText:e.text_preview||null},members);
  const storedValid=Boolean(e.suggested_crew_member_id&&names.has(e.suggested_crew_member_id));
  if(storedValid&&fresh.strength==='none')return [e.id,{suggestedCrewMemberId:e.suggested_crew_member_id,strength:e.match_strength,reason:e.match_reason}] as const;
  if(storedValid&&fresh.suggestedCrewMemberId&&fresh.suggestedCrewMemberId!==e.suggested_crew_member_id)return [e.id,{suggestedCrewMemberId:null,strength:'ambiguous',reason:'Eerdere en actuele herkenning verschillen; bevestig de bartender.'}] as const;
  return [e.id,fresh] as const;
 }));
 const supplierMatches=new Map((openPdfs.data||[]).map(e=>{const fields=(e.ai_fields||{}) as Record<string,{value?:string}>;return [e.id,matchSupplier(readSupplierEvidence(String(e.text_preview||''),e.supplier_name,fields.supplier_email?.value||null),allSuppliers,Boolean(effectiveMatches.get(e.id)?.suggestedCrewMemberId))] as const;}));
 const pendingForComparison=(openPdfs.data||[])
  .filter(e=>!e.linked_invoice_id&&effectiveMatches.get(e.id)?.suggestedCrewMemberId&&Array.isArray(e.project_numbers)&&e.project_numbers.length)
  .map(e=>({
   id:e.id,crew_member_id:String(effectiveMatches.get(e.id)?.suggestedCrewMemberId),
   project_numbers:e.project_numbers as string[],
   project_lines:auditedClaims(e.project_lines,auditMap.get(e.id)!)
  }));
 const comparisons=await loadCrewInvoiceComparisons([
  ...rawInvoices.filter(i=>i.crew_member_id!==null).map(i=>({
   id:i.id,crew_member_id:i.crew_member_id!,project_numbers:i.project_numbers,project_lines:i.project_lines
  })),...pendingForComparison
 ]);
 const historyById=await loadInvoiceHistoryBatch(db,[...rawInvoices.map(inv=>({id:inv.id,crew_member_id:inv.crew_member_id,supplier_id:inv.supplier_id,invoice_number:inv.invoice_number,total_amount:inv.total_amount,project_numbers:inv.project_numbers})),...(openPdfs.data||[]).filter(e=>!e.linked_invoice_id).map(e=>{const crew=effectiveMatches.get(e.id)?.suggestedCrewMemberId||null;const supplier=crew?null:supplierMatches.get(e.id)?.id||null;return {id:String(e.id),crew_member_id:crew,supplier_id:supplier,invoice_number:e.invoice_number,total_amount:auditMap.get(e.id)?.verifiedTotal?auditMap.get(e.id)?.gross:e.total_amount,project_numbers:e.project_numbers||[]};})]);
 const allMapped=rawInvoices.map(inv=>({
  ...inv,category_label:categoryLabel(categories,inv.category_code,inv.crew_member_id?'personeel':inv.cost_category),history_count:historyById.get(inv.id)?.length||0,project_numbers:inv.project_numbers||[],
  project_lines:Array.isArray(inv.project_lines)?inv.project_lines:[],
  extraction_id:linkedMap.get(inv.id)||null,
  billing_item_id:billingMap.get(inv.id)||null,
  name:inv.supplier_id?(supplierNames.get(inv.supplier_id)||'Onbekende leverancier'):(names.get(inv.crew_member_id||'')||'Onbekende medewerker')
 }));
 const visibleInvoices=view==='differences'?allMapped.filter(inv=>{
  const check=comparisons[inv.id];
  return Boolean(check&&['difference','missing_report'].includes(check.status))
   ||Boolean(check?.projects.some(project=>project.rateStatus
    &&project.rateStatus!=='match'&&project.rateStatus!=='not_checked'))
   ||Boolean(check?.projects.some(project=>Boolean(project.previousInvoiceClaims?.length)))||Boolean(inv.history_count);
 }) :allMapped;
 const filteredInvoices=view==='differences'?visibleInvoices.slice((page-1)*PAGE_SIZE,page*PAGE_SIZE):visibleInvoices;
 // Check every incoming PDF against registered invoices, INCLUDING the archive.
 // A paginated approval list is not a reliable duplicate index.
 const numbersFromInbox=[...new Set((openPdfs.data||[])
  .filter(e=>!e.linked_invoice_id&&e.invoice_number)
  .map(e=>String(e.invoice_number)))].slice(0,250);
 const previouslyRegistered=numbersFromInbox.length
  ?await db.from('crew_invoices')
   .select('id,invoice_number,invoice_date,total_amount,status,crew_member_id,supplier_id,project_numbers')
   .in('invoice_number',numbersFromInbox).limit(500)
  :{data:[],error:null};
 if(previouslyRegistered.error)throw new Error('Controle op bestaande facturen kon niet worden geladen.');
 const registeredInvoices=previouslyRegistered.data||[];
 const extractRows=(openPdfs.data||[]).map(e=>{
  const {text_preview:_text,...safe}=e;
  const audit=auditMap.get(e.id)||null;
  if(e.linked_invoice_id)return safe;
  const auditedGross=audit?.verifiedTotal&&audit.gross!==null?audit.gross:null;
  const storedGross=e.total_amount===null?null:Number(e.total_amount);
  const grossMismatch=auditedGross!==null&&storedGross!==null&&Math.abs(auditedGross-storedGross)>0.02;
  const visibleGross=auditedGross??storedGross;
  const match=effectiveMatches.get(e.id)!;
  const supplier=suppliers.find(s=>s.id===supplierMatches.get(e.id)?.id);
  const duplicateCandidates=registeredInvoices.filter(row=>(match.suggestedCrewMemberId?row.crew_member_id===match.suggestedCrewMemberId: supplier?row.supplier_id===supplier.id:false)&&String(row.invoice_number).trim().toLowerCase()===String(e.invoice_number||'').trim().toLowerCase());
  const exact=duplicateCandidates.find(row=>row.status!=='rejected'&&e.invoice_date===row.invoice_date
   &&visibleGross!==null&&row.total_amount!==null
   &&Math.abs(visibleGross-Number(row.total_amount))<0.01);
  const existing=exact||duplicateCandidates.find(row=>row.status!=='rejected')||duplicateCandidates[0];
  const existingInvoice=existing?{
   id:existing.id,invoice_number:existing.invoice_number,status:existing.status,
   invoice_date:existing.invoice_date,total_amount:existing.total_amount===null?null:Number(existing.total_amount),
   name:existing.supplier_id?supplierNames.get(existing.supplier_id)||'Leverancier':
    names.get(existing.crew_member_id||'')||'Bartender',
   project_numbers:existing.project_numbers||[],crew_member_id:existing.crew_member_id||null,supplier_id:existing.supplier_id||null,exact_match:Boolean(exact)
  }:null;
  return {...safe,supplier_match:supplierMatches.get(e.id),total_amount:visibleGross,
   recognition_total_amount:grossMismatch?storedGross:null,
   recognition_method:(e.ai_fields as Record<string,{value?:string}>|null)?.recognition_method?.value||null,existing_invoice:existingInvoice,history_count:historyById.get(e.id)?.length||0,suggested_crew_member_id:match.suggestedCrewMemberId,
   match_strength:match.strength,match_reason:match.reason,
   project_lines:audit?auditedClaims(e.project_lines,audit):e.project_lines,
   audit,preview_comparison:comparisons[e.id]||null};
 });
 const archiveInvoices=allMapped.map(inv=>({
  id:inv.id,invoice_number:inv.invoice_number,name:inv.name,total_amount:inv.total_amount,
  supplier_id:inv.supplier_id,billing_item_id:inv.billing_item_id,cost_category:inv.cost_category,
  status:inv.status,correction_reason:inv.correction_reason,updated_at:inv.updated_at,
  forwarded_at:inv.forwarded_at,forward_to:inv.forward_to,extraction_id:inv.extraction_id,
  project_numbers:inv.project_numbers,project_lines:inv.project_lines,
  audit:linkedAudits.get(inv.id)||null
 }));
 const searchQuery=search?'&q='+encodeURIComponent(search):'';
 return <main className="container invoiceOfficePage">
  <section className="hero"><div>
   <h1>Inkoopadministratie</h1>
   <p>Facturen controleren, koppelen en goedkeuren op één plek.</p>
   <p>Mailbox: <strong>{imapResult.data?.username||'Nog geen mailbox'}</strong> ·
     {imapResult.data?.enabled?' automatisch ophalen actief':' handmatig ophalen'}.</p>
  </div>
  <InvoiceInboxSync canSync={canManage} tested={Boolean(imapResult.data?.tested_at)}
    lastSyncAt={imapResult.data?.last_sync_at||null}
    lastSyncResult={imapResult.data?.last_sync_result||null}/>
  </section>
  <InvoiceOfficeTabs active={view} counts={{
   open:inboxCount.count||0,approve:openCount.count||0,archive:(archiveCount.count||0)+(rejectedAttachments.count||0),
   differences:view==='differences'?visibleInvoices.length:0
  }}/>
  <form className="invoiceOfficeSearch" method="get" action="/planning/crew-invoices">
   <input type="hidden" name="view" value={view}/>
   <input className="input" name="q" defaultValue={search} placeholder="Zoek op naam, factuurnummer of project"/>
   <button className="button secondary" type="submit">Zoeken</button>
   {search&&<Link className="button secondary" href={'/planning/crew-invoices?view='+view}>Wissen</Link>}
  </form>
  {targetId&&<div className="invoiceListToolbar"><Link className="button secondary" href={'/planning/crew-invoices?view='+view}>Alle facturen bekijken</Link></div>}
  <details className="invoiceOfficeTools">
   <summary>Handmatig toevoegen</summary>
   <div className="invoiceManualActions"><Link className="button secondary" href="/planning/crew-invoices?view=suppliers">Leveranciers beheren</Link><InvoiceManualSupplierAdd suppliers={suppliers} categories={categories} canManage={canManage}/></div>
  </details>
  {(view as InvoiceTab)==='archive'?<>
   <div className="invoiceSectionHeader"><h2>Afgehandelde en afgekeurde facturen</h2>
    <span>{invoicesResult.count||0} facturen · 25 per pagina</span></div>
   <InvoiceArchiveList invoices={archiveInvoices} highlightedInvoiceId={query.invoice||null}
    emails={(archivedEmailsResult?.data||[]) as {id:string;subject:string|null;sender:string|null;received_at:string|null;archive_reason:string|null;archived_at:string|null}[]}
    comparisons={comparisons} canManage={canManage}/>
   {pager(view,page,invoicesResult.count||0,searchQuery)}
  </>:view==='differences'?<>
   <div className="invoiceSectionHeader"><h2>Afwijkingen & ontbrekende shiftrapporten</h2>
    <span>{visibleInvoices.length} binnen de meest recente 300 openstaande facturen</span></div>
   {filteredInvoices.length?<CrewInvoiceAdminList highlightedInvoiceId={query.invoice||null} invoices={filteredInvoices} comparisons={comparisons}
    canManage={canManage} currentUserId={session.user.id} approvers={approvers}
    configuredOne={config.approver_one||''} configuredTwo={config.approver_two||''}
    configuredForwardTo={config.forward_email}/>:
    <div className="notice">Geen bekende afwijkingen in deze selectie. Onvolledig herkende facturen staan onder Nieuw binnengekomen.</div>}
   {pager(view,page,visibleInvoices.length,searchQuery)}
  </>:view==='open'?<>
   <section className="invoiceOfficeInbox">
    <div className="invoiceSectionHeader"><h2>Binnengekomen facturen</h2>
     <span>{inboxResult?.count||0} openstaand</span></div>
    <InvoiceInboxReview emails={emailRows.map(m=>({...m,attachments:Array.isArray(m.attachments)?m.attachments as {filename:string;path:string;size:number}[]:[]}))}
     extractions={extractRows} reviews={(attachmentReviews.data||[]) as import('@/components/InvoiceAttachmentDecision').AttachmentReview[]} members={members} suppliers={suppliers} categories={categories} canManage={canManage}/>
    {inboxPage>1||((inboxResult?.count||0)>PAGE_SIZE)?<div className="invoicePageNav">
     <span>Pagina {inboxPage} van {Math.ceil((inboxResult?.count||0)/PAGE_SIZE)||1}</span>
     {inboxPage>1&&<Link className="button secondary" href={'?view=open&inboxPage='+(inboxPage-1)+searchQuery}>Vorige e-mails</Link>}
     {inboxPage*PAGE_SIZE<(inboxResult?.count||0)&&<Link className="button secondary" href={'?view=open&inboxPage='+(inboxPage+1)+searchQuery}>Volgende e-mails</Link>}
    </div>:null}
   </section>
  </>:<>
   <section className="invoiceOfficePending">
    <div className="invoiceSectionHeader"><h2>Wacht op goedkeuring</h2>
     <span>{invoicesResult.count||0} facturen · <Link href={'?view=differences'+searchQuery}>Alleen afwijkingen</Link></span></div>
    <CrewInvoiceAdminList highlightedInvoiceId={query.invoice||null} invoices={visibleInvoices} comparisons={comparisons}
     canManage={canManage} currentUserId={session.user.id} approvers={approvers}
     configuredOne={config.approver_one||''} configuredTwo={config.approver_two||''}
     configuredForwardTo={config.forward_email}/>
    {pager(view,page,invoicesResult.count||0,searchQuery)}
   </section>
  </>}
 </main>;
}

