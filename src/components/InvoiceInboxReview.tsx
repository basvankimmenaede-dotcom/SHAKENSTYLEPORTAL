'use client';
import {useEffect,useState} from 'react';
import {useInvoiceBook,InvoiceBookFrame,InvoiceBookStart,InvoiceBookActions,InvoiceBookOtherActions} from './InvoiceBook';
import InvoiceHistoryPanel from './InvoiceHistoryPanel';
import InvoiceRentmanPlanning from './InvoiceRentmanPlanning';
import type {InvoiceHistoryMatch} from '@/lib/invoice-history';
import {useRouter} from 'next/navigation';
import Link from 'next/link';
import type {InvoiceLineAudit} from '@/lib/invoice-line-audit';
import type {InvoiceCheck} from '@/lib/invoice-shift-comparison';
import {FileText,RefreshCw,AlertCircle,Link2,ChevronDown} from 'lucide-react';
import InvoiceAttachmentDecision,{type AttachmentReview} from './InvoiceAttachmentDecision';
import {type InvoiceCategory,type InvoiceSupplier} from '@/lib/invoice-suppliers';
import type {SupplierMatch} from '@/lib/invoice-supplier-recognition';
import InvoiceSupplierEditor from './InvoiceSupplierEditor';
import InvoiceCategorySelect from './InvoiceCategorySelect';

type Attachment={filename:string;path:string;size:number};
type Email={id:string;sender:string|null;subject:string|null;received_at:string|null;status:string;attachments:Attachment[];error_message:string|null};
type Extraction={
 id:string;message_id:string;attachment_index:number;filename:string;storage_path:string;status:string;
 invoice_number:string|null;invoice_date:string|null;total_amount:number|null;supplier_name:string|null;
 suggested_crew_member_id:string|null;match_strength:string|null;match_reason:string|null;extraction_notes:string|null;linked_invoice_id:string|null;
 processing_provider:string|null;processed_at:string|null;recognition_method?:string|null;
 project_numbers:string[];project_lines:{project_number:string;work_hours:number|null;hourly_rate?:number|null;travel_hours:number|null;expenses_amount:number|null}[];
 audit?:InvoiceLineAudit|null;
 preview_comparison?:InvoiceCheck|null;
 recognition_total_amount?:number|null;
 existing_invoice?:{id:string;invoice_number:string;status:string;invoice_date:string|null;total_amount:number|null;
  name:string;project_numbers:string[];exact_match:boolean;crew_member_id?:string|null;supplier_id?:string|null}|null;
 history_count?:number;supplier_match?:SupplierMatch;
};
function existingInvoiceUrl(inv:{id:string;invoice_number:string;status:string}){
 const view=['approved','rejected'].includes(inv.status)?'archive':'approve';
 return '/planning/crew-invoices?view='+view+'&invoice='+encodeURIComponent(inv.id)+'#invoice-'+inv.id;
}
type Member={id:string;full_name:string;company_name:string|null;company_alias:string|null;invoice_email:string|null;email:string|null;rentman_email:string|null;login_email_override:string|null};
function auditEuro(amount:number|null,rate=false){return amount===null?'—':amount.toLocaleString('nl-NL',{style:'currency',currency:'EUR',...(rate?{minimumFractionDigits:2,maximumFractionDigits:4}:{})});}
function auditQty(value:number){return value.toLocaleString('nl-NL',{maximumFractionDigits:2});}
function displayDate(date:string|null){return date?new Date(date).toLocaleString('nl-NL',{dateStyle:'short',timeStyle:'short'}):'Onbekend';}
function statusLabel(status:string){
 return status==='linked'?'Gekoppeld':status==='extracted'?'Uitgelezen':status==='needs_review'?'Controle nodig':status==='failed'?'Uitlezen mislukt':status==='no_pdf'?'Geen PDF':status==='too_large'?'Te groot':'Ontvangen';
}
function RejectAttachment({messageId,index,busy,run}:{messageId:string;index:number;busy:boolean;run:(id:string,payload:Record<string,unknown>)=>Promise<void>}){
 const [open,setOpen]=useState(false),[reason,setReason]=useState('');
 return <div className="invoiceApprovalCorrection">
  {!open?<button type="button" className="button secondary" style={{color:'#dc2626'}} disabled={busy} onClick={()=>setOpen(true)}>Afkeuren</button>:
   <div role="group" aria-label="Factuur afkeuren">
    <strong>Factuur afkeuren</strong>
    <label>Reden (optioneel)<textarea className="input" rows={2} maxLength={1500} value={reason} onChange={e=>setReason(e.target.value)}/></label>
    <small>Alleen deze PDF gaat als afgekeurd naar het archief. Er wordt geen e-mail verstuurd.</small>
    <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
     <button type="button" className="button secondary" disabled={busy} onClick={()=>setOpen(false)}>Annuleren</button>
     <button type="button" className="button" style={{background:'#b91c1c',color:'#fff'}} disabled={busy} onClick={()=>void run(messageId,{action:'reject_attachment',attachmentIndex:index,reason})}>Afkeuring bevestigen</button>
    </div>
   </div>}
 </div>;
}
function ExtractedInvoice({item,review,linkedOptions,members,suppliers,categories,canManage,run,busy,openPdf,bookMode=false}:{
 item:Extraction;review:AttachmentReview|null;linkedOptions:{id:string;filename:string}[];bookMode?:boolean;
 members:Member[];suppliers:InvoiceSupplier[];categories:InvoiceCategory[];canManage:boolean;
 run:(id:string,payload:Record<string,unknown>)=>Promise<void>;busy:boolean;
 openPdf:(messageId:string,index:number,filename:string)=>void;
}){
 const supplierSuggestion=suppliers.find(s=>s.id===item.supplier_match?.id&&s.active!==false);
 const [partyType,setPartyType]=useState<'crew'|'supplier'|'unknown'>(item.supplier_match?.status==='conflict'?'unknown':item.suggested_crew_member_id?'crew':supplierSuggestion?'supplier':'unknown');
 const [addedSupplier,setAddedSupplier]=useState<InvoiceSupplier|null>(null);
 const [createSupplier,setCreateSupplier]=useState(false);
 const choices=[...suppliers.filter(s=>s.active!==false),...(addedSupplier&&!suppliers.some(s=>s.id===addedSupplier.id)?[addedSupplier]:[])];
 const [memberId,setMemberId]=useState(item.suggested_crew_member_id||'');
 const [historyMatches,setHistoryMatches]=useState<InvoiceHistoryMatch[]|null>(null);
 const [replacementConfirmed,setReplacementConfirmed]=useState(false);
 const [supplierId,setSupplierId]=useState(supplierSuggestion?.id||'');
 const [category,setCategory]=useState(supplierSuggestion?.default_category_code||supplierSuggestion?.default_cost_category||categories.find(c=>c.code===item.supplier_match?.evidence.categoryHint&&c.active)?.code||'overig');
 const [projectScope,setProjectScope]=useState('pending');
 const [invoiceNumber,setInvoiceNumber]=useState(item.invoice_number||'');
 const [invoiceDate,setInvoiceDate]=useState(item.invoice_date||'');
 const [totalAmount,setTotalAmount]=useState(item.total_amount===null?'':String(item.total_amount));
 const [projectText,setProjectText]=useState((item.project_numbers||[]).join(', '));
 const [projectLines,setProjectLines]=useState<Record<string,{work_hours:string;hourly_rate:string;travel_hours:string;expenses_amount:string}>>(
  Object.fromEntries((item.project_lines||[]).map(line=>[line.project_number,{
   work_hours:line.work_hours===null?'':String(line.work_hours),
   hourly_rate:line.hourly_rate==null?'':String(line.hourly_rate),
   travel_hours:line.travel_hours===null?'':String(line.travel_hours),
   expenses_amount:line.expenses_amount===null?'':String(line.expenses_amount)
  }]))
 );
 const projectNumbers=[...new Set(projectText.split(/[;,\s]+/).map(n=>n.trim()).filter(Boolean))].slice(0,15);
 const projectFormatValid=projectNumbers.every(n=>/^\d{4,8}$/.test(n));
 const changeProjectLine=(number:string,key:'work_hours'|'hourly_rate'|'travel_hours'|'expenses_amount',value:string)=>
  setProjectLines(previous=>({...previous,[number]:{...(previous[number]||{work_hours:'',hourly_rate:'',travel_hours:'',expenses_amount:''}),[key]:value}}));
 const linked=item.status==='linked';
 // Incoming PDF review stays compact; unmatched crew can be selected on demand.
 const [editing,setEditing]=useState(bookMode);
 useEffect(()=>{
  if(!editing)setTotalAmount(item.total_amount===null?'':String(item.total_amount));
 },[item.total_amount,editing]);
 const conciseNote=(item.extraction_notes||'')
  .replace(/SHAKENSTYLE PDF-herkenning; controleer de velden met het origineel\./gi,'')
  .replace(/Geen overeenkomst gevonden\. Selecteer de bartender handmatig\./gi,'')
  .replace(/Voorgestelde match:.*?Bevestig de koppeling na controle van de PDF\./gi,'').trim();
 const crewName=members.find(m=>m.id===memberId)?.full_name||'Nog niet gekoppeld';
 const sameSuggestedMember=Boolean(memberId)&&memberId===item.suggested_crew_member_id;
 const crewNotRecognized=!linked&&partyType==='crew'&&!members.some(m=>m.id===item.suggested_crew_member_id);
 const vendorName=choices.find(s=>s.id===supplierId)?.company_name||item.supplier_match?.evidence.name||item.supplier_name||'Nog niet gekozen';
 const numericHours=projectNumbers.map(n=>projectLines[n]?.work_hours).filter(v=>v!==undefined&&v!=='');
 const knownHours=numericHours.length===projectNumbers.length&&projectNumbers.length>0;
 const totalWork=knownHours?numericHours.reduce((sum,v)=>sum+Number(v||0),0):null;
 const amountNumber=totalAmount===''?null:Number(totalAmount);
 const priorNumber=historyMatches?.filter(m=>m.sameNumber)||[];
 const canReplace=priorNumber.length>0&&priorNumber.every(m=>m.canReplace);
 const historyKey=[memberId,supplierId,partyType,invoiceNumber,totalAmount,projectText].join('|');
 useEffect(()=>{setReplacementConfirmed(false);},[historyKey]);
 const existingRelevant=item.existing_invoice&&(partyType==='crew'?item.existing_invoice.crew_member_id===memberId:item.existing_invoice.supplier_id===supplierId)&&item.existing_invoice.invoice_number.trim().toLowerCase()===invoiceNumber.trim().toLowerCase();
 const amountIsCorrect=Boolean(item.audit?.verifiedTotal&&item.audit.gross!==null
  &&amountNumber!==null&&Number.isFinite(amountNumber)
  &&Math.abs(item.audit.gross-amountNumber)<=0.02);
 const amountIsDifferent=Boolean(item.audit&&item.audit.gross!==null
  &&amountNumber!==null&&Number.isFinite(amountNumber)
  &&Math.abs(item.audit.gross-amountNumber)>0.02);
 const amountTone=amountIsDifferent||Boolean(item.audit?.lines.some(row=>!row.verified))?'danger':amountIsCorrect?'success':'warning';
 if(review)return <div className="invoiceReviewPdf">
  <div className="invoiceReviewPdfTop"><div><FileText size={18}/><strong>{item.filename}</strong></div>
   <button type="button" className="button secondary" onClick={()=>openPdf(item.message_id,item.attachment_index,item.filename)}>PDF bekijken</button>
  </div>
  <InvoiceAttachmentDecision item={item} review={review} linkedOptions={linkedOptions} canManage={canManage} run={run} busy={busy}/>
 </div>;
 return <div className="invoiceReviewPdf">
  <div className="invoiceReviewPdfTop">
   <div><FileText size={18}/><strong>{item.filename}</strong><span className={'invoiceReviewStatus '+(linked?'linked':item.status==='failed'?'warning':'')}>{statusLabel(item.status)}</span>
    <span className="invoiceRecognitionMethod">{item.processing_provider==='google_document_ai'?'Google Document AI':
     item.recognition_method==='local_ocr'?'Automatisch via OCR':item.processing_provider==='pdf_text'?'Automatisch uit PDF':'Handmatig ingevoerd'}</span></div>
   <button type="button" className="button secondary" onClick={()=>openPdf(item.message_id,item.attachment_index,item.filename)}>PDF bekijken</button>
  </div>
  {item.status==='failed'?<div className="invoiceRecognitionFailure">
   <p className="invoiceReviewHint"><AlertCircle size={16}/> {item.extraction_notes||'Deze PDF kon niet automatisch worden uitgelezen.'}</p>
   {canManage&&<div className="invoicePdfUnprocessedActions">
    <button type="button" className="button secondary" disabled={busy} onClick={()=>run(item.message_id,{action:'prepare',attachmentIndex:item.attachment_index})}>Handmatig invullen</button>
    <button type="button" className="button secondary" disabled={busy} onClick={()=>run(item.message_id,{action:'extract'})}>Opnieuw herkennen</button>
   </div>}
  </div>:<>
   {!linked&&existingRelevant&&item.existing_invoice&&<div className="invoiceDuplicateNotice" role="status">
    <div><strong>{item.existing_invoice.status==='rejected'?'Eerder afgekeurd – mogelijke correctie':item.existing_invoice.exact_match?'Mogelijk duplicaat':'Mogelijk dubbel factuurnummer'}</strong>
      <span>{item.existing_invoice.name} · {item.existing_invoice.invoice_number} ·
       {item.existing_invoice.total_amount===null?' bedrag onbekend':
        Number(item.existing_invoice.total_amount).toLocaleString('nl-NL',{style:'currency',currency:'EUR'})}
       {' · '}{item.existing_invoice.status==='approved'?'Goedgekeurd':item.existing_invoice.status==='rejected'?'Afgekeurd':'Nog in behandeling'}
       {item.existing_invoice.project_numbers?.length?' · '+item.existing_invoice.project_numbers.map(n=>'#'+n).join(', '):''}
      </span>
    </div>
    <div className="invoiceDuplicateActions">
      <Link href={existingInvoiceUrl(item.existing_invoice)} target="_blank" rel="noopener noreferrer" className="button secondary">Bestaande factuur bekijken</Link>
      {canManage&&item.existing_invoice.exact_match&&item.existing_invoice.status!=='rejected'&&<button type="button" className="button secondary" disabled={busy}
       onClick={()=>{if(window.confirm('Alleen deze bijlage als duplicaat registreren? Controleer eerst de eerdere factuur.'))void run(item.id,{action:'classify',kind:'ignored',note:'Duplicaat van factuur '+item.existing_invoice!.invoice_number});}}>
       Als duplicaat archiveren</button>}
    </div>
   </div>}
  <div className="invoiceQuickReview">
    <div className="invoiceQuickFacts">
     <div><small>Factuurnummer</small><strong>{invoiceNumber||'Niet herkend'}</strong></div>
     <div><small>Factuurdatum</small><strong>{invoiceDate?new Date(invoiceDate+'T12:00:00').toLocaleDateString('nl-NL'):'Niet herkend'}</strong></div>
     <div className={'invoiceQuickAmount invoiceQuickAmount--'+amountTone}>
      <small>Factuurbedrag</small>
      <strong>{totalAmount!==''&&Number.isFinite(Number(totalAmount))?Number(totalAmount).toLocaleString('nl-NL',{style:'currency',currency:'EUR'}):'Niet herkend'}</strong>
      <small>{amountTone==='success'?'✓ PDF-bedrag klopt':amountTone==='danger'?'✕ Factuurregels wijken af':'! Nog te controleren'}</small>
     </div>
     <div className={crewNotRecognized?'invoiceQuickCrewMissing':''}><small>{partyType==='crew'?'Bartender':partyType==='supplier'?'Leverancier':'Afzender controleren'}</small><strong>{partyType==='crew'?crewName:vendorName}</strong>
      {crewNotRecognized&&<small>✕ Niet automatisch herkend</small>}
      {partyType==='crew'&&!memberId&&item.supplier_name&&<small>Op PDF: {item.supplier_name}</small>}</div>
    </div>
    <div className="invoiceQuickProject">
     <span><strong>Project</strong> {projectNumbers.length?projectNumbers.map(n=>'#'+n).join(' · '):'Niet herkend'}</span>
     {partyType==='crew'&&<span><strong>Gefactureerde uren</strong> {totalWork===null?'Niet herkend':totalWork.toLocaleString('nl-NL')+' u'}</span>}
     {partyType==='crew'&&<span><strong>Uurtarief</strong> {projectNumbers.map(n=>projectLines[n]?.hourly_rate).filter(Boolean).length?[...new Set(projectNumbers.map(n=>projectLines[n]?.hourly_rate).filter(Boolean))].map(r=>auditEuro(Number(r),true)).join(' / '):'Niet herkend'}</span>}
     {partyType==='crew'&&<span className={'invoiceQuickMatch '+(crewNotRecognized&&!memberId?'danger':sameSuggestedMember&&item.match_strength==='strong'?'verified':'')}>{sameSuggestedMember?(item.match_strength==='strong'?'Sterke match':item.match_strength==='possible'?'Mogelijke match':'Controleer koppeling'):(memberId?'Handmatig gekozen':'Bartender niet herkend')}</span>}
    </div>
    {crewNotRecognized&&canManage&&<p className="invoiceQuickNote">Leg de naam op de factuur en de handelsnaam vast bij het juiste profiel in <Link href="/admin/users/crew" target="_blank" rel="noopener noreferrer">Crewadministratie</Link>. Kies daarna Opnieuw herkennen.</p>}
    {conciseNote&&<p className="invoiceQuickNote" title={conciseNote}>{conciseNote}</p>}
    <div className="invoiceQuickControls">
     <span>{linked?'Factuur gekoppeld':'Controleer de PDF en bevestig de koppeling.'}</span>
     {!linked&&canManage&&<button className="button secondary" type="button" aria-expanded={editing}
      onClick={()=>setEditing(value=>!value)}>{editing?'Velden sluiten':partyType==='crew'&&!memberId?'Bartender kiezen':'Gegevens aanpassen'}</button>}
    </div>
   </div>

   {!linked&&item.audit&&item.audit.lines.length>0&&<div className="invoiceAuditCompact">
    <div className="invoiceAuditHeader">
     <strong>Automatische controle van factuurregels</strong>
     <span className={'invoiceAuditStatus invoiceAuditStatus--'+(item.audit.verifiedTotal?'success':'warning')}>
      {item.audit.verifiedTotal?'✓ Bedragen kloppen':'! Bedragen controleren'}</span>
    </div>
    <div className="invoiceAuditRows">
     {item.audit.lines.map((line,i)=><div className={'invoiceAuditRow '+(line.verified?'invoiceAuditRow--success':'invoiceAuditRow--warning')} key={i}>
      <span>{line.description}{line.projectNumber?' · #'+line.projectNumber:line.kind==='hours'?' · Project ontbreekt':''}
       <small>{auditQty(line.quantity)} × {line.unitPrice===null?'tarief onbekend':auditEuro(line.unitPrice,true)}{line.vatRate===null?'':' · '+line.vatRate+'% btw'}</small>
      </span>
      <strong>{line.verified?'✓ ':'! '}{auditEuro(line.net)}</strong>
     </div>)}
    </div>
    <div className={'invoiceAuditTotals '+(item.audit.verifiedTotal?'invoiceAuditTotals--success':'invoiceAuditTotals--warning')}>
     <span>Excl. btw <strong>{auditEuro(item.audit.net)}</strong></span>
     <span>Btw <strong>{auditEuro(item.audit.vat)}</strong></span>
     <span>Factuurtotaal <strong>{auditEuro(item.audit.gross)}</strong></span>
    </div>
    {item.recognition_total_amount!==null&&item.recognition_total_amount!==undefined&&item.audit.gross!==null&&
     <p className="invoiceAuditAlert invoiceAuditAlert--danger">
      <strong>Herkenningsfout hersteld:</strong> eerder {auditEuro(item.recognition_total_amount)} uitgelezen;
      de PDF en de factuurregels geven {auditEuro(item.audit.gross)} aan.
     </p>}
    {item.audit.warnings.length>0&&<p className={'invoiceAuditAlert '+(item.audit.lines.some(row=>!row.verified)||item.audit.warnings.some(w=>/werktijden/.test(w))?'invoiceAuditAlert--danger':'invoiceAuditAlert--warning')}>{item.audit.warnings.join(' ')}</p>}
    {sameSuggestedMember&&projectNumbers.join(',')===(item.project_numbers||[]).join(',')&&item.preview_comparison?.projects.map(p=><div className={'invoiceAuditShift invoiceAuditShift--'+
     (p.status==='difference'||p.rateStatus==='difference'?'danger':p.status==='match'&&p.rateStatus==='match'?'success':'warning')} key={p.projectNumber}>
     <strong>Shiftrapport · #{p.projectNumber}</strong>
     <span>Factuur {p.invoicedHours===null?'uren niet herkend':auditQty(p.invoicedHours)+' uur'} ·
      {p.plannedShifts===0?'Shiftrapport ontbreekt':'Planning '+auditQty(p.plannedHours)+' uur'} ·
      {p.plannedShifts===0?'Geen shiftrapport beschikbaar':p.submittedShifts<p.plannedShifts?
       (p.plannedShifts-p.submittedShifts)+' shiftrapport(en) ontbreken':
       auditQty(p.reportedHours)+' uur gerapporteerd'}
     </span>
     {p.rateStatus==='not_registered'&&<small>Afgesproken tarief ontbreekt in Crewadministratie.</small>}
     {p.rateStatus==='difference'&&<small>Uurtarief wijkt af: {auditEuro(p.invoicedHourlyRate??null)} tegenover {auditEuro(p.agreedHourlyRate??null)}.</small>}
    </div>)}
    <small className="invoiceAuditDisclaimer">Bedragen zijn uitsluitend rekenkundig gecontroleerd. De urenafspraak, bonnetjes en goedkeuring moeten apart worden bevestigd.</small>
   </div>}
   {!linked&&item.supplier_match?.bankWarning&&<p className="invoiceV2Status difference" role="alert">{item.supplier_match.bankWarning}</p>}
   {!linked&&canManage&&partyType!=='crew'&&!supplierId&&<div className="invoiceV2Proposal"><strong>{item.supplier_match?.status==='conflict'?'Afzendergegevens spreken elkaar tegen':item.supplier_match?.evidence.name?'Voorgestelde leverancier: '+item.supplier_match.evidence.name:'Leverancier nog niet gekoppeld'}</strong><span>{item.supplier_match?.reason||'Kies een leverancier of controleer het voorstel.'}</span><div className="invoiceV2Inline"><button type="button" className="button secondary" onClick={()=>{setPartyType('supplier');setEditing(true);setCreateSupplier(true);}}>{item.supplier_match?.evidence.name?'Voorstel bekijken & aanmaken':'+ Nieuwe leverancier toevoegen'}</button><button type="button" className="button secondary" onClick={()=>{setPartyType('supplier');setEditing(true);setCreateSupplier(false);}}>Bestaande kiezen</button></div></div>}
   {editing&&!linked&&<div className="invoiceQuickEditor">
   <div className="invoiceReviewFields">
    <label><span>Factuurnummer</span><input className="input" value={invoiceNumber} onChange={e=>setInvoiceNumber(e.target.value)} maxLength={64} disabled={linked||!canManage}/></label>
    <label><span>Factuurdatum</span><input className="input" type="date" value={invoiceDate} onChange={e=>setInvoiceDate(e.target.value)} disabled={linked||!canManage}/></label>
    <label><span>Totaalbedrag (€)</span><input className="input" type="number" step="0.01" min="0" value={totalAmount} onChange={e=>setTotalAmount(e.target.value)} placeholder="0,00" disabled={linked||!canManage}/></label>
    <label><span>Type factuur</span><select className="select" value={partyType} onChange={e=>setPartyType(e.target.value as 'crew'|'supplier'|'unknown')} disabled={linked||!canManage}>
     <option value="unknown">Kies afzendertype</option><option value="crew">Bartender / freelance personeel</option><option value="supplier">Andere leverancier</option>
    </select></label>
    {partyType==='unknown'?null:partyType==='crew'?<label><span>Bartender</span><select className="select" value={memberId} onChange={e=>setMemberId(e.target.value)} disabled={linked||!canManage}>
     <option value="">Kies bartender</option>{members.map(m=><option key={m.id} value={m.id}>{m.full_name}{m.company_name?' · '+m.company_name:''}</option>)}
    </select></label>:
    <><label><span>Leverancier</span><select className="select" value={supplierId} onChange={e=>{
      const id=e.target.value;setSupplierId(id);
      const selected=choices.find(s=>s.id===id);setCategory(selected?.default_category_code||selected?.default_cost_category||'overig');
     }} disabled={linked||!canManage}>
      <option value="">Kies leverancier</option>{choices.map(s=><option key={s.id} value={s.id}>{s.company_name}</option>)}
     </select></label>
     <label><span>Kostensoort</span><InvoiceCategorySelect categories={categories} value={category} onChange={setCategory} disabled={linked||!canManage}/></label></>}
   </div>
   {createSupplier&&canManage&&partyType==='supplier'&&<InvoiceSupplierEditor categories={categories} evidence={item.supplier_match?.evidence} onSaved={s=>{setAddedSupplier(s);setSupplierId(s.id);setCategory(s.default_category_code||s.default_cost_category);setCreateSupplier(false);}} onCancel={()=>setCreateSupplier(false)}/>}
   <div className="invoiceProjectEntry">
     <label><span>{partyType==='supplier'?'Rentman-projectnummer(s) (optioneel)':'Projectnummer(s) op de PDF'}</span><input className="input" value={projectText}
       placeholder="Bijv. 11057, 11059" onChange={e=>setProjectText(e.target.value)} disabled={linked||!canManage}/></label>
     <small>Vul meerdere nummers gescheiden door een komma in. Dit zijn Rentman-projectnummers, geen interne ID’s.</small>
     {partyType==='supplier'&&!projectNumbers.length&&<label>Projecttoewijzing<select className="select" value={projectScope} onChange={e=>setProjectScope(e.target.value)}><option value="pending">Project nog te bepalen</option><option value="general">Algemene kosten (bewust geen project)</option></select></label>}
     {partyType==='crew'&&projectNumbers.length>0&&projectFormatValid&&<div className="invoiceProjectHours">
       {projectNumbers.map(number=><div className="invoiceProjectHoursRow" key={number}>
        <strong>#{number}</strong>
        {([
          ['work_hours','Gewerkte uren'],
          ['hourly_rate','Uurtarief (€)'],
          ['travel_hours','Reisuren'],
          ['expenses_amount','Onkosten (€)']
         ] as const).map(([key,label])=><label key={key}><span>{label}</span>
         <input className="input" type="number" step="0.01" min="0" placeholder="Niet herkend"
          disabled={linked||!canManage}
          value={projectLines[number]?.[key]||''}
          onChange={e=>changeProjectLine(number,key,e.target.value)}
         /></label>)}
       </div>)}
       <p className="invoiceProjectHoursHint">Laat ontbrekende uren leeg; ga niet uit van de geplande tijden. De portal vergelijkt alleen ingevulde gegevens met ingediende shiftrapporten.</p>
      </div>}
     {!projectFormatValid&&<p className="invoiceProjectHoursHint">Gebruik alleen geldige projectnummers van 4 tot 8 cijfers.</p>}
    </div>

   </div>}
   {!linked&&partyType==='crew'&&<InvoiceRentmanPlanning memberId={memberId} projectNumbers={projectNumbers.filter(n=>/^\d{4,8}$/.test(n))} invoiceHours={Object.fromEntries(projectNumbers.map(n=>[n,projectLines[n]?.work_hours||null]))} invoiceRates={Object.fromEntries(projectNumbers.map(n=>[n,projectLines[n]?.hourly_rate||null]))}/>}
   {!linked&&<InvoiceHistoryPanel input={{crew_member_id:partyType==='crew'?memberId:null,supplier_id:partyType==='supplier'?supplierId:null,invoice_number:invoiceNumber,total_amount:amountNumber!==null&&Number.isFinite(amountNumber)?amountNumber:null,project_numbers:projectNumbers.filter(n=>/^\d{4,8}$/.test(n))}} revision={item.processed_at||''} onMatches={setHistoryMatches}/>}
   {!linked&&canManage&&canReplace&&<label className="invoiceCorrectionConfirm"><input type="checkbox" checked={replacementConfirmed} onChange={e=>setReplacementConfirmed(e.target.checked)}/><span>Dit is een gecorrigeerde PDF met hetzelfde factuurnummer. Bewaar de eerder afgekeurde versie in het archief en registreer deze nieuwe versie.</span></label>}
   <div className="invoiceReviewFooter">
    <span>{linked?'Deze factuur is gekoppeld.':partyType==='supplier'?'Controleer de gegevens met de originele PDF. Projectkoppeling is optioneel.':'Controleer de herkende gegevens met de PDF. Je moet de koppeling altijd zelf bevestigen.'}</span>
    <InvoiceBookOtherActions bookMode={bookMode}>{!linked&&canManage&&<button className="button secondary" type="button" disabled={busy} onClick={()=>{
      if(window.confirm('Deze PDF opnieuw herkennen? Nog niet gekoppelde invoervelden worden opnieuw gevuld.'))
       void run(item.message_id,{action:'extract'});
    }}>Opnieuw herkennen</button>}</InvoiceBookOtherActions>
    <InvoiceBookActions bookMode={bookMode}>{!linked&&canManage&&<button className="button orange" type="button"
      disabled={busy||partyType==='unknown'||(canReplace&&!replacementConfirmed)||(partyType==='crew'?!memberId:!supplierId)||!projectFormatValid||!invoiceNumber.trim()||totalAmount.trim()===''||!Number.isFinite(Number(totalAmount))}
      onClick={()=>run(item.message_id,{action:'link',extractionId:item.id,partyType,memberId,supplierId,replaceRejected:canReplace&&replacementConfirmed,costCategory:categories.find(c=>c.code===category)?.legacy_code||'overig',categoryCode:category,projectScope,invoiceNumber:invoiceNumber.trim(),invoiceDate,totalAmount:Number(totalAmount),
       projectNumbers,projectLines:partyType==='crew'?projectNumbers.map(project_number=>({
        project_number,work_hours:projectLines[project_number]?.work_hours||null,
        hourly_rate:projectLines[project_number]?.hourly_rate||null,
        travel_hours:projectLines[project_number]?.travel_hours||null,
        expenses_amount:projectLines[project_number]?.expenses_amount||null
       })):[]})}>
      <Link2 size={15}/> {bookMode?'Koppelen & volgende':partyType==='crew'?'Koppelen aan bartender':'Koppelen aan leverancier'}</button>}</InvoiceBookActions>
   </div>
  </>}
  {!linked&&canManage&&<InvoiceBookOtherActions bookMode={bookMode}><RejectAttachment messageId={item.message_id} index={item.attachment_index} busy={busy} run={run}/></InvoiceBookOtherActions>}
  <InvoiceBookOtherActions bookMode={bookMode}>{!linked&&<details className={'invoiceQueueMore '+(bookMode?'invoiceBookActionDetails':'')}><summary className={bookMode?'button secondary':undefined}>Andere actie: bonnetje of duplicaat</summary>
   <div className={bookMode?'invoiceBookActionPopover':undefined}><InvoiceAttachmentDecision item={item} review={null} linkedOptions={linkedOptions} canManage={canManage} run={run} busy={busy}/></div>
  </details>}</InvoiceBookOtherActions>
 </div>;
}
export default function InvoiceInboxReview({emails,extractions,reviews,members,suppliers,categories,canManage}:{
 emails:Email[];extractions:Extraction[];reviews:AttachmentReview[];
 members:Member[];suppliers:InvoiceSupplier[];categories:InvoiceCategory[];canManage:boolean;
}){
 const book=useInvoiceBook();
 const [busy,setBusy]=useState<string|null>(null);
 const [error,setError]=useState('');
 const [notice,setNotice]=useState('');
 const [duplicateLink,setDuplicateLink]=useState<string|null>(null);
 const [archiveTarget,setArchiveTarget]=useState<string|null>(null);
 const [archiveReason,setArchiveReason]=useState('');
 const [errorEmailId,setErrorEmailId]=useState<string|null>(null);
 const [hiddenEmailIds,setHiddenEmailIds]=useState<Set<string>>(()=>new Set());
 useEffect(()=>{
  if(!notice)return;
  const timer=window.setTimeout(()=>setNotice(''),5000);
  return ()=>window.clearTimeout(timer);
 },[notice]);
 const [expanded,setExpanded]=useState<string|null>(null);
 const [preview,setPreview]=useState<{id:string;index:number;filename:string}|null>(null);
 const openPdf=(id:string,index:number,filename:string)=>setPreview({id,index,filename});
 const router=useRouter();
 async function run(id:string,payload:Record<string,unknown>){
  if(busy)return;
  const sourceEmailId=extractions.find(x=>x.id===id)?.message_id||id;
  setBusy(id);setError('');setErrorEmailId(null);setNotice('');setDuplicateLink(null);
  try{
   const endpoint=payload.action==='classify'||payload.action==='reopen'?
    '/api/crew/admin/invoice-attachments/':'/api/crew/admin/invoice-extraction/';
   const response=await fetch(endpoint+encodeURIComponent(id),{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)
   });
   const contentType=response.headers.get('content-type')||'';
   const data=contentType.includes('application/json')?await response.json():{error:'De server gaf geen geldig antwoord. Controleer je sessie of probeer opnieuw.'};
   if(!response.ok){
    if(response.status===409&&typeof data.existingInvoiceUrl==='string'&&data.existingInvoiceUrl.startsWith('/planning/crew-invoices?'))
     setDuplicateLink(data.existingInvoiceUrl);
    throw new Error(data.error||'Verwerken is mislukt.');
   }
   if(payload.action==='archive'){
    setArchiveTarget(null);setArchiveReason('');
    setHiddenEmailIds(previous=>new Set(previous).add(sourceEmailId));
   }else router.refresh();
   if(payload.action==='extract'||payload.action==='prepare')book.setDirty(false);
   if(payload.action==='link'||payload.action==='classify'||payload.action==='archive'||payload.action==='reject_attachment'){
    const keys=payload.action==='archive'?book.keys.filter(k=>k.startsWith(sourceEmailId+':')):[sourceEmailId+':'+(payload.action==='reject_attachment'?Number(payload.attachmentIndex):extractions.find(x=>x.id===(payload.action==='link'?payload.extractionId:id))?.attachment_index??-1)];
    book.finish(keys);
   }
   setNotice(data.message||'Verwerkt.');
  }catch(e){
   setErrorEmailId(sourceEmailId);
   setError(e instanceof Error?e.message:'Verwerking mislukt.');
  }
  finally{setBusy(null);}
 }

 const visibleEmails=emails.filter(mail=>!hiddenEmailIds.has(mail.id));
 // Render one selectable row for EVERY attachment, not one huge email card
 // containing all PDFs. Email-level archiving still acts on the entire email.
 const inboxRows=visibleEmails.flatMap(mail=>{
  const docs=extractions.filter(x=>x.message_id===mail.id);
  if(mail.attachments?.length)return mail.attachments.map((file,index)=>({
   mail,item:docs.find(x=>x.attachment_index===index)||null,index,filename:file.filename
  }));
  if(docs.length)return docs.map(item=>({mail,item,index:item.attachment_index,filename:item.filename}));
  return [{mail,item:null,index:-1,filename:'Geen PDF-bijlage'}];
 });
 const bookRows=inboxRows.filter(row=>row.item?.status!=='linked'&&!reviews.some(r=>r.extraction_id===row.item?.id));
 const bookKeys=bookRows.map(row=>row.mail.id+':'+row.index);
 const currentRow=bookRows.find(row=>row.mail.id+':'+row.index===book.current);
 const renderedRows=book.active?bookRows.filter(row=>row===currentRow):inboxRows;
 const content=<section className="card invoiceReviewSection invoiceQueueSection">
  <div className="invoiceReviewHeading">
   <div><h2>Nieuwe facturen</h2><p>Open alleen de facturen die aandacht nodig hebben.</p></div>
   <span className="invoiceReviewCounter">{inboxRows.length} bijlagen</span>
   <InvoiceBookStart count={bookKeys.length} onClick={()=>book.start(bookKeys)}/>
  </div>
  {(error||notice)&&<div className={'invoiceReviewMessage '+(error?'error':'success')} role={error?'alert':'status'}>
   <span>{error||notice}</span>
   {duplicateLink&&<Link href={duplicateLink}>Bekijk bestaande factuur</Link>}
  </div>}
  {!inboxRows.length?<p className="invoiceReviewEmpty">Geen inkomende documenten</p>:
   <div className="invoiceReviewList invoiceQueueList"><div className="invoiceListHead"><span>Bartender / leverancier</span><span>Project · uren</span><span>Bedrag</span><span>Controle</span><span/></div>{renderedRows.map(row=>{
    const {mail,item,index,filename}=row;
    const documents=extractions.filter(x=>x.message_id===mail.id);
    const options=documents.filter(x=>x.linked_invoice_id).map(x=>({id:x.linked_invoice_id!,filename:x.filename}));
    const review=item?reviews.find(r=>r.extraction_id===item.id)||null:null;
    const rowKey=mail.id+':'+index;
    const isExpanded=book.active||expanded===rowKey;
    const exactDuplicate=Boolean(item?.existing_invoice?.exact_match);
    const billed=item?.audit?.workHours??(
      item?.project_lines?.length&&item.project_lines.every(line=>line.work_hours!==null)
       ?item.project_lines.reduce((sum,line)=>sum+Number(line.work_hours||0),0):null
    );
    const billedRates=[...new Set((item?.project_lines||[]).flatMap(line=>line.hourly_rate==null?[]:[Number(line.hourly_rate)]))];
    const displayName=item?.suggested_crew_member_id
     ?members.find(m=>m.id===item.suggested_crew_member_id)?.full_name
     :null;
    const name=displayName||item?.supplier_match?.evidence.name||item?.supplier_name||mail.subject||filename;
    const knownSupplier=Boolean(item?.supplier_match?.status==='known');
    const proposedSupplier=Boolean(!displayName&&item?.supplier_match?.evidence.name&&item.supplier_match.status!=='conflict');
    const crewNotRecognized=Boolean(item&&!displayName&&!knownSupplier&&!proposedSupplier&&item.status!=='linked'&&item.status!=='failed');
    const projects=(item?.project_numbers||[]).map(n=>'#'+n).join(' · ');
    const audit=item?.audit;
    const amountMismatch=Boolean(audit?.gross!==null&&audit?.gross!==undefined
      &&item?.total_amount!==null&&item?.total_amount!==undefined
      &&Math.abs(audit.gross-item.total_amount)>0.02);
    const lineMismatch=Boolean(audit?.lines.some(row=>!row.verified));
    const financialTone=amountMismatch?'danger':lineMismatch?'danger':audit?.verifiedTotal?'success':'warning';
    const financialLabel=amountMismatch||lineMismatch?'Bedrag wijkt af':audit?.verifiedTotal?'Bedrag klopt':'Bedrag controleren';
    const checks=item?.preview_comparison?.projects||[];
    const shiftDifference=Boolean(audit?.warnings.some(w=>/werktijden komen niet overeen/i.test(w)))||checks.some(p=>p.status==='difference'&&p.plannedShifts>0&&p.submittedShifts>=p.plannedShifts||p.rateStatus==='difference'
      ||(p.cumulativeOverbilledHours||0)>0.05);
    const shiftMatch=checks.length>0&&checks.every(p=>p.status==='match'&&p.rateStatus==='match');
    const shiftTone=shiftDifference?'danger':shiftMatch?'success':'warning';
    const shiftLabel=shiftDifference?'Uren / tarief afwijken':shiftMatch?'Uren kloppen':
      checks.some(p=>p.status==='missing_report')?'Rapport ontbreekt':
      checks.length?'Uren controleren':'Rapport onbekend';
    const amount=item?.total_amount;
    return <article className="invoiceReviewItem invoiceQueueItem" key={rowKey}>
     {!book.active&&<button type="button" className="invoiceReviewItemHeader invoiceQueueRow"
      aria-expanded={isExpanded} aria-controls={'invoice-queue-'+rowKey}
      onClick={()=>setExpanded(isExpanded?null:rowKey)}>
      <span className="invoiceQueueIdentity">
       <strong>{name}</strong>
       <small>{item?.invoice_number||filename}{item?.invoice_number?' · '+filename:''}</small>
      </span>
      <span className="invoiceQueueProject">
       <strong>{projects||'Project onbekend'}</strong>
       <small>{knownSupplier||proposedSupplier?'Leveranciersfactuur':billed===null||billed===undefined?'Uren onbekend':auditQty(billed)+' uur'+(billedRates.length===1?' · '+auditEuro(billedRates[0],true)+'/u':'')}</small>
      </span>
      <span className="invoiceQueuePrice">{amount===null||amount===undefined?'Bedrag onbekend':auditEuro(Number(amount))}</span>
      <span className="invoiceQueueFlags">
       {review?<span className="invoiceQueueFlag invoiceQueueFlag--neutral">
        {review.classification==='receipt'?'Bonnetje':review.classification==='ignored'?'Niet relevant':review.classification==='rejected'?'Afgekeurd':'Bewijsstuk'}
       </span>:item?.status==='linked'?<span className="invoiceQueueFlag invoiceQueueFlag--neutral">Gekoppeld</span>:
        exactDuplicate?<span className="invoiceQueueFlag invoiceQueueFlag--danger">Mogelijk duplicaat</span>:
        item?.status==='failed'?<span className="invoiceQueueFlag invoiceQueueFlag--danger">PDF mislukt</span>:
        !item?<span className="invoiceQueueFlag invoiceQueueFlag--warning">Nog uitlezen</span>:
        <>
         {crewNotRecognized&&<span className="invoiceQueueFlag invoiceQueueFlag--danger">Afzender controleren</span>}
         {proposedSupplier&&!knownSupplier&&<span className="invoiceQueueFlag invoiceQueueFlag--warning">Leveranciersvoorstel</span>}
         {Boolean(item?.history_count)&&<span className="invoiceQueueFlag invoiceQueueFlag--warning">Eerder gefactureerd</span>}
         <span className={'invoiceQueueFlag invoiceQueueFlag--'+financialTone}>{financialLabel}</span>
         {!knownSupplier&&!proposedSupplier&&<span className={'invoiceQueueFlag invoiceQueueFlag--'+shiftTone}>{shiftLabel}</span>}
        </>}
      </span>
      <ChevronDown className={'invoiceCompactChevron '+(isExpanded?'open':'')} size={16}/>
     </button>}
     {isExpanded&&<div id={'invoice-queue-'+rowKey} className="invoiceReviewExpanded invoiceQueueDetail">
      <div className="invoiceQueueEmailMeta">{mail.subject||filename} · {mail.sender||'Afzender onbekend'} · {displayDate(mail.received_at)}
       {mail.attachments?.length>1?' · '+mail.attachments.length+' bijlagen in deze e-mail':''}
      </div>
      {error&&errorEmailId===mail.id&&<p className="invoiceReviewMessage error" role="alert">
       {error} {duplicateLink&&<Link href={duplicateLink}>Bekijk bestaande factuur</Link>}
      </p>}
      {mail.error_message&&<p className="invoiceReviewHint">{mail.error_message}</p>}
      {item?<ExtractedInvoice key={item.id+':'+(item.processed_at||'')} item={item}
        review={review} linkedOptions={options} members={members} suppliers={suppliers} categories={categories}
        canManage={canManage} run={run} busy={Boolean(busy)} openPdf={openPdf} bookMode={book.active}/>:
       <div className="invoiceReviewUnprocessed">
        <span>Deze bijlage is nog niet uitgelezen.</span>
        <div className="invoicePdfUnprocessedActions">
         {index>=0&&<button type="button" className="button secondary" onClick={()=>openPdf(mail.id,index,filename)}>PDF bekijken</button>}
         {canManage&&index>=0&&<button type="button" className="button secondary" disabled={Boolean(busy)}
          onClick={()=>run(mail.id,{action:'prepare',attachmentIndex:index})}>Handmatig invullen</button>}
         {canManage&&index>=0&&<RejectAttachment messageId={mail.id} index={index} busy={Boolean(busy)} run={run}/>}
         <InvoiceBookActions bookMode={book.active}>{canManage&&<button type="button" className="button orange" disabled={Boolean(busy)}
          onClick={()=>run(mail.id,{action:'extract'})}><RefreshCw size={14}/> Automatisch herkennen</button>}</InvoiceBookActions>
        </div>
       </div>}
      <InvoiceBookOtherActions bookMode={book.active}>{canManage&&<details className={'invoiceQueueMore invoiceQueueEmailMore '+(book.active?'invoiceBookActionDetails':'')}>
       <summary className={book.active?'button secondary':undefined}>E-mail archiveren{mail.attachments?.length>1?' (alle bijlagen)':''}</summary>
       <div className={'invoiceEmailArchiveAction '+(book.active?'invoiceBookActionPopover':'')}>
        {archiveTarget===mail.id?
         <div className="invoiceArchiveInlineEditor">
          <label htmlFor={'archive-reason-'+rowKey}>Archiefreden</label>
          <input id={'archive-reason-'+rowKey} autoFocus className="input"
           placeholder="Bijv. dubbele factuur" maxLength={250}
           value={archiveReason} onChange={e=>setArchiveReason(e.target.value)}/>
          <div className="invoiceArchiveInlineActions">
           <button type="button" className="button secondary" disabled={Boolean(busy)||archiveReason.trim().length<5}
            onClick={()=>void run(mail.id,{action:'archive',reason:archiveReason.trim()})}>
            {busy===mail.id?'Archiveren…':'Archiveren bevestigen'}</button>
           <button type="button" className="button secondary" disabled={Boolean(busy)}
            onClick={()=>{setArchiveTarget(null);setArchiveReason('');}}>Annuleren</button>
          </div>
          <small>Minimaal 5 tekens. De originele PDF blijft bewaard.</small>
         </div>:
         <button type="button" className="button secondary" disabled={Boolean(busy)}
          onClick={()=>{
           setArchiveTarget(mail.id);
           setArchiveReason(exactDuplicate?'Duplicaat van factuur '+item!.invoice_number:'');
           setError('');
          }}>E-mail archiveren</button>}
        {mail.attachments?.length>1&&<small>Let op: deze actie verplaatst alle bijlagen van de e-mail.</small>}
       </div>
      </details>}</InvoiceBookOtherActions>
     </div>}
    </article>;
   })}</div>}
   {preview&&<div className="invoicePdfOverlay" role="dialog" aria-modal="true" aria-label={'Factuur bekijken: '+preview.filename}>
     <div className="invoicePdfDialog">
       <div className="invoicePdfDialogHeader">
         <strong>{preview.filename}</strong>
         <div><a href={'/api/crew/admin/invoice-messages/'+preview.id+'/pdf/'+preview.index}
           target="_blank" rel="noopener noreferrer" className="button secondary">Open in nieuw tabblad</a>
         <button className="button secondary" type="button" onClick={()=>setPreview(null)}>Sluiten</button></div>
       </div>
       <iframe title={'PDF: '+preview.filename}
         src={'/api/crew/admin/invoice-messages/'+preview.id+'/pdf/'+preview.index}
         className="invoicePdfFrame"/>
     </div>
   </div>}
 </section>;
 if(book.active)return <InvoiceBookFrame book={book} busy={Boolean(busy)} title={currentRow?.item?.supplier_name||currentRow?.filename||'Factuurcontrole'} pdfUrl={currentRow&&currentRow.index>=0?'/api/crew/admin/invoice-messages/'+encodeURIComponent(currentRow.mail.id)+'/pdf/'+currentRow.index:null}>
  {currentRow?content:<p className="invoiceBookNoPdf">Deze bijlage is inmiddels verwerkt of niet meer beschikbaar. Ga naar de volgende factuur.</p>}
 </InvoiceBookFrame>;
 return content;
}

