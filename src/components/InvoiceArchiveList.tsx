'use client';
import {useState} from 'react';
import {useRouter} from 'next/navigation';
import {FileText,Mail,ArchiveRestore} from 'lucide-react';
import type {InvoiceCheck} from '@/lib/invoice-shift-comparison';
import type {InvoiceLineAudit} from '@/lib/invoice-line-audit';
import InvoiceShiftComparison from '@/components/InvoiceShiftComparison';
type ArchivedInvoice={
 id:string;invoice_number:string;name:string;total_amount:number|null;billing_item_id:string|null;
 supplier_id:string|null;cost_category:string|null;
 status:string;correction_reason:string|null;updated_at:string;
 forwarded_at:string|null;forward_to:string|null;extraction_id:string|null;
 project_numbers:string[];
 project_lines?:{project_number:string;work_hours:number|null;hourly_rate?:number|null;expenses_amount:number|null}[];
 audit?:InvoiceLineAudit|null;
};
type ArchivedEmail={id:string;subject:string|null;sender:string|null;received_at:string|null;archive_reason:string|null;archived_at:string|null};
const date=(value:string|null)=>value?new Date(value).toLocaleDateString('nl-NL'):'—';
export default function InvoiceArchiveList({invoices,emails,comparisons,canManage,highlightedInvoiceId}:{
 invoices:ArchivedInvoice[];emails:ArchivedEmail[];comparisons:Record<string,InvoiceCheck>;canManage:boolean;highlightedInvoiceId?:string|null;
}){
 const router=useRouter();
 const [busy,setBusy]=useState<string|null>(null);
 const [error,setError]=useState('');
 async function restore(id:string){
  if(!canManage||busy)return;
  setBusy(id);setError('');
  try{
   const response=await fetch('/api/crew/admin/invoice-extraction/'+encodeURIComponent(id),{
    method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'restore'})
   });
   const data=await response.json();
   if(!response.ok)throw Error(data.error||'Herstellen mislukt.');
   router.refresh();
  }catch(e){setError(e instanceof Error?e.message:'Herstellen mislukt.');}
  finally{setBusy(null);}
 }
 return <div className="invoiceArchiveList">
  {error&&<p className="invoiceReviewMessage error" role="alert">{error}</p>}
  {!invoices.length&&!emails.length&&<div className="notice">Geen documenten in het archief voor deze selectie.</div>}
  {invoices.length>0&&<div className="invoiceListHead"><span>Bartender / leverancier</span><span>Project · uren</span><span>Bedrag</span><span>Status · datum</span><span/></div>}
  {invoices.map(inv=>{const rejected=inv.status==='rejected';return <details id={'invoice-'+inv.id} open={highlightedInvoiceId===inv.id}
       className={'invoiceArchiveEntry '+(highlightedInvoiceId===inv.id?'invoiceFocused':'')} key={inv.id}>
   <summary>
    <span className="invoiceArchiveFile"><FileText size={18}/><span><strong>{inv.name}</strong><small>{inv.invoice_number}</small></span></span>
    <span className="invoiceQueueProject"><strong>{(inv.project_numbers||[]).map(n=>'#'+n).join(' · ')||(inv.supplier_id?'Algemene kosten':'Projectnummer niet vastgelegd')}</strong><small>{inv.project_lines?.length&&inv.project_lines.every(l=>l.work_hours!==null)?inv.project_lines.reduce((sum,l)=>sum+Number(l.work_hours||0),0).toLocaleString('nl-NL')+' uur':'—'}</small></span>
    <span className="invoiceQueuePrice">{inv.total_amount===null?'Bedrag onbekend':Number(inv.total_amount).toLocaleString('nl-NL',{style:'currency',currency:'EUR'})}</span>
    <span className="invoiceArchiveState"><span className={'invoiceReviewStatus '+(rejected?'rejected':'linked')}>{rejected?'Afgekeurd':'Afgehandeld'}</span><small>{date(rejected?inv.updated_at:inv.forwarded_at)}</small></span>
    <span>⌄</span>
   </summary>
   <div className="invoiceArchiveEntryDetail">
    {rejected?<><p>Factuur afgekeurd, niet doorgestuurd en eventueel eerste akkoord ingetrokken.</p>
     <p><strong>Reden:</strong> {inv.correction_reason||'Geen reden geregistreerd.'}</p></>:
     <p>Goedgekeurd door twee accounts en verzonden via SMTP naar {inv.forward_to||'het boekhoudadres'} op {date(inv.forwarded_at)}. Ontvangst door de boekhouding is niet afzonderlijk bevestigd. Deze factuur kun je hier niet meer afkeuren; eventuele correcties lopen via de administratie.</p>}
    {inv.extraction_id&&<a className="button secondary" href={'/api/crew/admin/invoice-extraction/'+inv.extraction_id+'/pdf'}
      target="_blank" rel="noopener noreferrer">Originele PDF bekijken</a>}
    {canManage&&inv.supplier_id&&!rejected&&<a className="button secondary"
      href={inv.billing_item_id?'/planning/billing/'+encodeURIComponent(inv.billing_item_id):'/planning/billing?supplierInvoice='+encodeURIComponent(inv.id)}>
      {inv.billing_item_id?'Gekoppeld aan facturatie':'Koppelen aan handmatige factuur'}
    </a>}
    {inv.audit&&inv.audit.lines.length>0&&<div className="invoiceAuditCompact">
     <div className="invoiceAuditHeader"><strong>Hercontrole originele PDF (bestaande boeking blijft ongewijzigd)</strong>
      <span className={inv.audit.verifiedTotal?'invoiceAuditOkay':'invoiceAuditPending'}>
       {inv.audit.verifiedTotal?'Bedragen kloppen':'Controle onvolledig'}</span>
     </div>
     <div className="invoiceAuditRows">{inv.audit.lines.map((line,i)=><div className="invoiceAuditRow" key={i}>
      <span>{line.description}<small>{line.quantity.toLocaleString('nl-NL')} × {line.unitPrice===null?'tarief onbekend':line.unitPrice.toLocaleString('nl-NL',{style:'currency',currency:'EUR'})}</small></span>
      <strong>{line.net.toLocaleString('nl-NL',{style:'currency',currency:'EUR'})}</strong>
     </div>)}</div>
     {inv.audit.workHours!==null&&inv.project_lines?.length===1
      &&inv.project_lines[0].work_hours!==null
      &&Math.abs(inv.project_lines[0].work_hours-inv.audit.workHours)>0.05
      &&<p className="invoiceAuditWarning">LET OP: opgeslagen factuururen {inv.project_lines[0].work_hours} uur,
       originele PDF {inv.audit.workHours} uur. Controleer de oorspronkelijke boeking.</p>}
     <div className="invoiceAuditTotals">
      <span>Excl. btw <strong>{inv.audit.net?.toLocaleString('nl-NL',{style:'currency',currency:'EUR'})||'—'}</strong></span>
      <span>Btw <strong>{inv.audit.vat?.toLocaleString('nl-NL',{style:'currency',currency:'EUR'})||'—'}</strong></span>
      <span>Incl. btw <strong>{inv.audit.gross?.toLocaleString('nl-NL',{style:'currency',currency:'EUR'})||'—'}</strong></span>
     </div>
     {inv.audit.warnings.length>0&&<p className="invoiceAuditWarning">{inv.audit.warnings.slice(0,2).join(' ')}</p>}
    </div>}
    {comparisons[inv.id]&&comparisons[inv.id].projects.length>0&&<InvoiceShiftComparison comparison={comparisons[inv.id]}/>}
   </div>
  </details>;})}
  {emails.length>0&&<section className="invoiceArchivedOther">
   <h3>Overige gearchiveerde e-mails</h3>
   {emails.map(mail=><div className="invoiceArchivedEmail" key={mail.id}>
    <Mail size={17}/><span><strong>{mail.subject||'Zonder onderwerp'}</strong>
     <small>{mail.sender||'Afzender onbekend'} · {date(mail.archived_at)} · {mail.archive_reason||'Handmatig gearchiveerd'}</small></span>
    {canManage&&<button className="button secondary" type="button" disabled={busy===mail.id} onClick={()=>void restore(mail.id)}>
      <ArchiveRestore size={15}/> Herstellen
    </button>}
   </div>)}
  </section>}
  <div className="invoiceArchiveNote">Facturen blijven bewaard met hun originele PDF en goedkeuringen. Het archief verwijdert geen bestanden.</div>
 </div>;
}
