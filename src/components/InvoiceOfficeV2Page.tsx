import Link from 'next/link';
import {createAdminClient} from '@/lib/supabase/admin';
import {officeCategories} from '@/lib/invoice-office-server';
import {loadOfficeDocuments,loadArchiveSelection,fullRows} from '@/lib/invoice-archive-server';
import {archiveUUID,type ArchiveQuery} from '@/lib/invoice-archive-v2';
import InvoiceOfficeTabs from './InvoiceOfficeTabs';
import InvoiceSupplierDirectory from './InvoiceSupplierDirectory';
import InvoiceCategoryManager from './InvoiceCategoryManager';
import InvoiceArchiveV2 from './InvoiceArchiveV2';
import InvoiceProcessingSettings from './InvoiceProcessingSettings';
import InvoiceEmailSettings from './InvoiceEmailSettings';
import {getInvoiceProcessingSettings,listEligibleApprovers} from '@/lib/invoice-processing-settings';
import {getImapRow,safeImapStatus} from '@/lib/invoice-imap';
import {auditInvoiceText,type InvoiceLineAudit} from '@/lib/invoice-line-audit';
import {loadCrewInvoiceComparisons} from '@/lib/invoice-comparison-loader';
export default async function InvoiceOfficeV2Page({view,query,canManage,isAdmin}:{view:'archive'|'suppliers'|'settings';query:ArchiveQuery;canManage:boolean;isAdmin:boolean}){
 const db=createAdminClient();const [open,archive,inbox,rejectedAttachments]=await Promise.all([db.from('crew_invoices').select('id',{count:'exact',head:true}).in('status',['received','in_review','correction_sending','correction_needed']),db.from('crew_invoices').select('id',{count:'exact',head:true}).in('status',['approved','rejected']),db.from('invoice_inbox_messages').select('id',{count:'exact',head:true}).is('archived_at',null),db.from('invoice_attachment_reviews').select('id',{count:'exact',head:true}).eq('classification','rejected')]);
 const counts={open:inbox.count||0,approve:open.count||0,archive:(archive.count||0)+(rejectedAttachments.count||0),differences:0};
 let content;
 if(view==='suppliers'){
  const data=await loadOfficeDocuments(db,{allInvoices:true,includeOther:false});
  // Only billing managers may see/edit complete bank information. Everyone sees historical names.
  const suppliers=data.suppliers.map(s=>canManage?s:{...s,verified_iban:s.verified_iban?'••••'+s.verified_iban.slice(-4):null,notes:null});
  const selected=archiveUUID(query.supplier);content=<InvoiceSupplierDirectory suppliers={suppliers} categories={data.categories} rows={data.rows.filter(r=>r.party==='supplier')} canManage={canManage} initialSupplier={selected}/>;
 }else if(view==='settings'){
  const categories=await officeCategories(db);
  const settings=isAdmin?await Promise.all([getInvoiceProcessingSettings(),listEligibleApprovers(),getImapRow(),db.from('planning_settings').select('incoming_invoice_email').eq('id',1).maybeSingle()]):null;
  content=<><InvoiceCategoryManager categories={categories} canManage={canManage}/>{settings&&<><details className="invoiceV2Entry"><summary className="invoiceV2Group">Goedkeuring en doorsturen</summary><InvoiceProcessingSettings initial={{approverOne:settings[0].approver_one||'',approverTwo:settings[0].approver_two||'',forwardEmail:settings[0].forward_email}} accounts={settings[1]}/></details><details className="invoiceV2Entry"><summary className="invoiceV2Group">Factuurmailbox</summary><InvoiceEmailSettings email={settings[3].data?.incoming_invoice_email||''} imap={safeImapStatus(settings[2])}/></details></>}</>;
 }else{
  const data=await loadArchiveSelection(db,query);const target=archiveUUID(query.invoice);
  const selected=target?data.rows.filter(r=>r.invoiceId===target):data.selected;
  const total=selected.length,page=Math.max(1,Math.min(Math.max(1,Math.ceil(total/25)),Number.parseInt(query.page||'1',10)||1));
  const rows=selected.slice((page-1)*25,page*25),ids=rows.flatMap(r=>r.invoiceId?[r.invoiceId]:[]),extractionIds=rows.flatMap(r=>r.extractionId&&r.invoiceId?[r.extractionId]:[]);
  const [history,pdfs,claims,approvers]=await Promise.all([
   ids.length?fullRows<{invoice_id:string;actor_id:string;action:string;description:string;created_at:string}>(o=>db.from('invoice_approval_audit').select('invoice_id,actor_id,action,description,created_at').in('invoice_id',ids).order('created_at').order('id').range(o,o+499)):[],
   extractionIds.length?db.from('invoice_pdf_extractions').select('id,linked_invoice_id,text_preview,project_numbers,total_amount').in('id',extractionIds):{data:[],error:null},
   ids.length?db.from('crew_invoices').select('id,crew_member_id,project_numbers,project_lines').in('id',ids).not('crew_member_id','is',null):{data:[],error:null},
   listEligibleApprovers()
  ]);
  if(pdfs.error||claims.error)throw Error('Factuurdetails niet beschikbaar.');
  const actorIds=[...new Set([...history.map(h=>h.actor_id),...rows.flatMap(r=>[r.firstBy,r.secondBy].filter((x):x is string=>Boolean(x)))])];
  const actors=actorIds.length?await db.from('profiles').select('id,full_name').in('id',actorIds):{data:[],error:null};
  const allApprovers=[...new Map([...approvers,...(actors.data||[]).map(a=>({id:a.id,full_name:a.full_name||'Historisch account'}))].map(a=>[a.id,a])).values()];
  const names=new Map(allApprovers.map(a=>[a.id,a.full_name]));
  const events=history.map(h=>({...h,actor:names.get(h.actor_id)||'Historisch account'}));
  const audits:Record<string,InvoiceLineAudit>={};for(const p of pdfs.data||[]){if(p.linked_invoice_id)audits[p.linked_invoice_id]=auditInvoiceText(String(p.text_preview||''),p.project_numbers||[],p.total_amount===null?null:Number(p.total_amount));}
  const comparisons=await loadCrewInvoiceComparisons((claims.data||[]).filter(i=>i.crew_member_id).map(i=>({id:i.id,crew_member_id:i.crew_member_id!,project_numbers:i.project_numbers,project_lines:i.project_lines})));
  content=<>{target&&<Link className="button secondary" href="/planning/crew-invoices?view=archive">Alle facturen bekijken</Link>}<InvoiceArchiveV2 rows={rows} filters={data.filters} categories={data.categories} suppliers={data.suppliers.map(s=>({id:s.id,company_name:s.company_name,active:s.active,default_cost_category:s.default_cost_category,contact_email:null}))} crew={data.crew.map(m=>({id:m.id,full_name:m.full_name}))} approvers={allApprovers} counts={{all:data.rows.length,approved:data.rows.filter(r=>r.status==='approved').length,rejected:data.rows.filter(r=>r.status==='rejected').length,other:data.rows.filter(r=>!r.invoiceId&&r.status!=='rejected').length}} events={events} audits={audits} comparisons={comparisons} canManage={canManage} highlighted={target} page={page} total={total}/></>;
 }
 return <main className="container invoiceOfficePage"><section className="hero"><div><h1>Inkoopadministratie</h1><p>Facturen, leveranciers en documenten op één plek.</p></div></section><InvoiceOfficeTabs active={view} counts={counts}/>{content}</main>;
}

