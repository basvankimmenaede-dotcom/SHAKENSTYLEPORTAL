'use client';
import Link from 'next/link';
import {useEffect,useRef,useState} from 'react';
import {mergeApprovalState,hasOwnApproval,type ApprovalState} from '@/lib/invoice-approval-state';
import {useInvoiceBook,InvoiceBookFrame,InvoiceBookStart,InvoiceBookActions,InvoiceBookOtherActions} from './InvoiceBook';
import InvoiceHistoryPanel from './InvoiceHistoryPanel';
import InvoiceRentmanPlanning from './InvoiceRentmanPlanning';
import {useRouter} from 'next/navigation';
import {CheckCircle2,Clock3,MailCheck,AlertTriangle,ChevronDown} from 'lucide-react';
import type {InvoiceCheck} from '@/lib/invoice-shift-comparison';
import {crewInvoiceApprovalReview} from '@/lib/invoice-shift-comparison';
import {canDeclineInvoice} from '@/lib/invoice-decision';
import {INVOICE_COST_CATEGORY_LABELS,type InvoiceCostCategory} from '@/lib/invoice-suppliers';

type Invoice={
 id:string;crew_member_id:string|null;invoice_date?:string|null;history_count?:number;extraction_id:string|null;supplier_id:string|null;billing_item_id:string|null;cost_category:string|null;category_label?:string;invoice_number:string;name:string;total_amount:number|null;status:string;
 correction_reason:string|null;created_at:string;updated_at:string;approved_first_by:string|null;approved_second_by:string|null;
 project_numbers:string[];project_lines:{project_number:string;work_hours:number|null;hourly_rate?:number|null;travel_hours:number|null;expenses_amount:number|null}[];
 approval_policy_one:string|null;approval_policy_two:string|null;forward_to:string|null;
 forwarded_at:string|null;forward_attempted_at:string|null;forward_error:string|null;
};
type Approver={id:string;full_name:string};
export default function CrewInvoiceAdminList({invoices,canManage,currentUserId,approvers,configuredOne,configuredTwo,configuredForwardTo,comparisons,highlightedInvoiceId}:{
 invoices:Invoice[];canManage:boolean;currentUserId:string;approvers:Approver[];
 configuredOne:string;configuredTwo:string;configuredForwardTo:string;comparisons:Record<string,InvoiceCheck>;highlightedInvoiceId?:string|null;
}){
 const book=useInvoiceBook();
 const [bookReadOnly,setBookReadOnly]=useState(false);
 const [expanded,setExpanded]=useState<string|null>(highlightedInvoiceId&&invoices.some(i=>i.id===highlightedInvoiceId)?highlightedInvoiceId:null);
 const [selected,setSelected]=useState<string|null>(null);
 const [approvalConfirm,setApprovalConfirm]=useState<{id:string;differences:string[];warnings:string[]}|null>(null);
 const [decision,setDecision]=useState<'reject'|'correct'>('correct');
 const [reason,setReason]=useState('');
 const [error,setError]=useState('');
 const [saving,setSaving]=useState<string|null>(null);
 const inFlight=useRef(false);
 const [savedApprovals,setSavedApprovals]=useState<Record<string,ApprovalState>>({});
 const [notice,setNotice]=useState('');
 const [hiddenIds,setHiddenIds]=useState<Set<string>>(()=>new Set());
 useEffect(()=>{
  if(!notice)return;
  const timer=window.setTimeout(()=>setNotice(''),5000);
  return ()=>window.clearTimeout(timer);
 },[notice]);
 const [preview,setPreview]=useState<{id:string;number:string}|null>(null);
 const [editId,setEditId]=useState<string|null>(null);
 const [editProjects,setEditProjects]=useState('');
 const [editLines,setEditLines]=useState<Record<string,{work_hours:string;hourly_rate:string;travel_hours:string;expenses_amount:string}>>({});
 const editNumbers=[...new Set(editProjects.split(/[\s;,]+/).map(s=>s.trim()).filter(Boolean))].slice(0,15);
 const editValid=editNumbers.every(n=>/^\d{4,8}$/.test(n));
 const setLine=(number:string,key:'work_hours'|'hourly_rate'|'travel_hours'|'expenses_amount',value:string)=>{
   setEditLines(previous=>({...previous,[number]:{...(previous[number]||{work_hours:'',hourly_rate:'',travel_hours:'',expenses_amount:''}),[key]:value}}));
 };
 const startEdit=(inv:Invoice)=>{
  setEditId(inv.id);setEditProjects((inv.project_numbers||[]).join(', '));
  setEditLines(Object.fromEntries((inv.project_lines||[]).map(line=>[line.project_number,{
   work_hours:line.work_hours===null?'':String(line.work_hours),
   hourly_rate:line.hourly_rate==null?'':String(line.hourly_rate),
   travel_hours:line.travel_hours===null?'':String(line.travel_hours),
   expenses_amount:line.expenses_amount===null?'':String(line.expenses_amount)
  }])));
 };
 const router=useRouter();
 const toggleInvoice=(id:string)=>{
  setExpanded(current=>current===id?null:id);
  setSelected(null);setEditId(null);setReason('');setApprovalConfirm(null);
 };
 const labels:Record<string,string>={
  received:'Ontvangen',in_review:'In behandeling',correction_sending:'Correctiemail controleren',
  correction_needed:'Correctie nodig',rejected:'Afgekeurd',approved:'Goedgekeurd'
 };
 const names=new Map(approvers.map(a=>[a.id,a.full_name]));
 const ready=Boolean(configuredOne&&configuredTwo&&configuredOne!==configuredTwo&&configuredForwardTo);
 async function post(id:string,url:string,payload:Record<string,unknown>={}){
  if(!canManage||inFlight.current)return;
  inFlight.current=true;
  setSaving(id);setError('');setNotice('');
  try{
   const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify(payload)});
   const contentType=response.headers.get('content-type')||'';
   const result=contentType.includes('application/json')?await response.json():{error:'Er is een serverfout opgetreden. Vernieuw het overzicht.'};
   if(url.endsWith('/approve')&&result.approvalState?.id===id){
    const state=result.approvalState as ApprovalState;
    setSavedApprovals(previous=>({...previous,[id]:state}));
    if(!response.ok)router.refresh();
   }
   if(!response.ok&&url.endsWith('/approve')&&response.status===409&&Array.isArray(result.confirmationRequired)&&result.confirmationRequired.length){
    setApprovalConfirm({id,differences:result.confirmationRequired,warnings:Array.isArray(result.warnings)?result.warnings:[]});
    return;
   }
   if(!response.ok)throw Error(result.error||'Verzenden mislukt.');
   setApprovalConfirm(null);setSelected(null);setReason('');setDecision('correct');
   if(!url.endsWith('/project-review'))setExpanded(null);
   setNotice(result.message||'Verwerkt.');
   if(url.endsWith('/reject')||url.endsWith('/request-correction')){
    setHiddenIds(previous=>new Set(previous).add(id));
   }else router.refresh();
   if(url.endsWith('/approve')||url.endsWith('/reject')||url.endsWith('/request-correction'))book.finish([id],url.endsWith('/approve')?'processed':'correction');
   if(url.endsWith('/project-review')){book.setDirty(false);setEditId(null);}
  }catch(e){setError(e instanceof Error?e.message:'Actie mislukt.');if(url.endsWith('/approve'))router.refresh();}
  finally{inFlight.current=false;setSaving(null);}
 }
 const visibleInvoices=invoices.filter(inv=>!hiddenIds.has(inv.id)).map(inv=>mergeApprovalState(inv,savedApprovals[inv.id])).filter(inv=>!['approved','rejected'].includes(inv.status));
 const bookEligible=visibleInvoices.filter(inv=>canManage&&ready&&[inv.approval_policy_one||configuredOne,inv.approval_policy_two||configuredTwo].includes(currentUserId)&&!hasOwnApproval(inv,currentUserId)&&!inv.approved_second_by&&!inv.forward_attempted_at&&['received','in_review'].includes(inv.status));
 const bookCurrent=visibleInvoices.find(inv=>inv.id===book.current);
 const renderedInvoices=book.active?visibleInvoices.filter(inv=>inv.id===book.current):visibleInvoices;
 if(!visibleInvoices.length&&!book.active)return <p className="invoiceQueueEmpty">Geen openstaande facturen</p>;
 const content=<div className="stack invoiceApprovalList">
  {!book.active&&<div className="invoiceListToolbar invoiceV2Inline"><InvoiceBookStart count={bookEligible.length} label="Start goedkeuringsronde" onClick={()=>{setBookReadOnly(false);book.start(bookEligible.map(inv=>inv.id));}}/><button className="button secondary" type="button" onClick={()=>{setBookReadOnly(true);book.start(visibleInvoices.map(inv=>inv.id));}}>Factuurboek bekijken</button><small>Nog door jou: {bookEligible.length} · Overige openstaande: {visibleInvoices.length-bookEligible.length}</small></div>}
  {!book.active&&<div className="invoiceListHead"><span>Bartender / leverancier</span><span>Project · uren</span><span>Bedrag</span><span>Controle · akkoord</span><span/></div>}
  {(error||notice)&&<p className={'invoiceProcessMessage '+(error?'error':'success')} role={error?'alert':'status'}>{error||notice}</p>}
  {!ready&&<div className="notice">Stel eerst twee goedkeurders en het boekhoudadres in bij <Link href="/planning/instellingen/factuurverwerking">Factuurverwerking</Link>.</div>}
  {renderedInvoices.map(inv=>{
   const first=inv.approved_first_by,second=inv.approved_second_by;
   const approverIds=[inv.approval_policy_one||configuredOne,inv.approval_policy_two||configuredTwo];
   const allowed=(!book.active||!bookReadOnly)&&canManage&&ready&&approverIds.includes(currentUserId)&&!hasOwnApproval(inv,currentUserId)&&!second&&!inv.forward_attempted_at
     &&['received','in_review'].includes(inv.status);
   const canDecline=(!book.active||!bookReadOnly)&&canDeclineInvoice(inv,currentUserId,canManage,configuredOne,configuredTwo);
   const forwarding=Boolean(second&&!inv.forwarded_at);
   const approved=inv.status==='approved'&&Boolean(inv.forwarded_at);
   const supplierInvoice=Boolean(inv.supplier_id);
   const review=comparisons[inv.id]||{status:'unverified' as const,projects:[]};
   const approvalReview=supplierInvoice?{warnings:[],differences:[]}:crewInvoiceApprovalReview(review);
   const hasDifferences=approvalReview.differences.length>0;
   const hasWarnings=approvalReview.warnings.length>0;
   const canEdit=(!book.active||!bookReadOnly)&&canManage&&['received','in_review'].includes(inv.status)&&!first&&!second&&!inv.forward_attempted_at;
   const priorInvoiceExists=Boolean(inv.history_count)||review.projects.some(p=>Boolean(p.previousInvoiceClaims?.length));
   const comparisonLabel=supplierInvoice?'Leverancier':hasDifferences?'Afwijking':
    hasWarnings?'Controle nodig':priorInvoiceExists?'Eerder gefactureerd':
    'Uren & tarief kloppen';
   const expandedNow=book.active||expanded===inv.id;
   return <section key={inv.id} id={'invoice-'+inv.id}
        className={'card invoiceApprovalCard invoiceApprovalCompact '+(highlightedInvoiceId===inv.id?'invoiceFocused':'')}>
    {!book.active&&<button className="invoiceCompactToggle" type="button" aria-expanded={expandedNow}
     aria-controls={expandedNow?'invoice-details-'+inv.id:undefined} onClick={()=>toggleInvoice(inv.id)}>
     <span className="invoiceCompactIdentity"><strong>{inv.name}</strong>
      <span>{inv.invoice_number}{inv.invoice_date?' · '+new Date(inv.invoice_date+'T12:00:00').toLocaleDateString('nl-NL'):''}</span>
     </span>
     <span className="invoiceQueueProject"><strong>{inv.project_numbers?.length?inv.project_numbers.map(n=>'#'+n).join(' · '):'Geen projectnummer'}</strong><small>{inv.project_lines?.length&&inv.project_lines.every(l=>l.work_hours!==null)?inv.project_lines.reduce((sum,l)=>sum+Number(l.work_hours||0),0).toLocaleString('nl-NL')+' uur':'Uren onbekend'}</small></span>
     <span className="invoiceCompactAmount">{inv.total_amount===null?'Bedrag onbekend':Number(inv.total_amount).toLocaleString('nl-NL',{style:'currency',currency:'EUR'})}</span>
     <span className="invoiceCompactFlags">
      <span className={'invoiceCompactComparison '+(supplierInvoice?'':hasDifferences?'danger':hasWarnings||priorInvoiceExists?'attention':'match')}>{comparisonLabel}</span>
      {Boolean(inv.history_count)&&<span className="invoiceQueueFlag invoiceQueueFlag--warning">Eerder gefactureerd</span>}
      <span className="invoiceCompactProgress">{hasOwnApproval(inv,currentUserId)?(second?'Jouw akkoord · 2/2':'Jouw akkoord · 1/2'):second?'2/2 akkoord':first?'1/2 akkoord':'0/2 akkoord'}</span>
      {(forwarding||inv.status==='correction_sending'||inv.status==='correction_needed')&&
       <span className="invoiceCompactState">{forwarding?'Verzending controleren':labels[inv.status]}</span>}
     </span>
     <ChevronDown className={'invoiceCompactChevron '+(expandedNow?'open':'')} size={18}/>
    </button>}
    {expandedNow&&<div id={'invoice-details-'+inv.id} className="invoiceCompactDetails">
    <div className="invoiceApprovalFacts"><span>Factuurtotaal <strong>{inv.total_amount===null?'Onbekend':Number(inv.total_amount).toLocaleString('nl-NL',{style:'currency',currency:'EUR'})}</strong></span><span>{second?'2':first?'1':'0'}/2 akkoord</span></div>
    {inv.correction_reason&&<p className="muted">Correctiereden: {inv.correction_reason}</p>}
    {supplierInvoice?<div className="invoiceSupplierCompact">
      <strong>Leverancier · {inv.category_label||INVOICE_COST_CATEGORY_LABELS[inv.cost_category as InvoiceCostCategory]||'Overig'}</strong>
      <span>{(inv.project_numbers||[]).length?(inv.project_numbers||[]).map(n=>'#'+n).join(' · '):'Algemene kosten'} · Geen shiftrapport nodig</span>
     </div>:<InvoiceRentmanPlanning memberId={inv.crew_member_id} projectNumbers={editId===inv.id&&editValid?editNumbers:inv.project_numbers} invoiceHours={editId===inv.id?Object.fromEntries(editNumbers.map(n=>[n,editLines[n]?.work_hours||null])):Object.fromEntries(inv.project_lines.map(line=>[line.project_number,line.work_hours]))} invoiceRates={editId===inv.id?Object.fromEntries(editNumbers.map(n=>[n,editLines[n]?.hourly_rate||null])):Object.fromEntries(inv.project_lines.map(line=>[line.project_number,line.hourly_rate]))} comparison={editId===inv.id?undefined:review}/>} 
    {canEdit&&editId===inv.id&&<div className="invoiceProjectEditor">
      <strong>Projectgegevens controleren</strong>
      <label><span>Projectnummer(s)</span><input className="input" value={editProjects}
       onChange={e=>setEditProjects(e.target.value)} placeholder="Bijv. 11057, 11059"/></label>
      <p>{supplierInvoice?'Een leveranciersfactuur mag ook zonder projectnummer worden opgeslagen.':'Controleer de uren per project tegen de originele PDF. Laat onbekende gegevens leeg.'}</p>
      {!supplierInvoice&&editValid&&editNumbers.map(n=><div className="invoiceProjectHoursRow" key={n}>
       <strong>#{n}</strong>
       {([['work_hours','Factuururen'],['hourly_rate','Uurtarief (€)'],['travel_hours','Reisuren'],['expenses_amount','Onkosten (€)']] as const)
        .map(([key,label])=><label key={key}><span>{label}</span>
         <input className="input" type="number" step="0.01" min="0" value={editLines[n]?.[key]||''}
          onChange={e=>setLine(n,key,e.target.value)} placeholder="Niet vermeld"/></label>)}
      </div>)}
      {!editValid?<p className="error">Controleer de projectnummers.</p>:null}
      <div className="invoiceProjectEditorActions"><button className="button orange" type="button" disabled={!editValid||Boolean(saving)}
       onClick={()=>post(inv.id,'/api/crew/admin/invoices/'+inv.id+'/project-review',{projectNumbers:editNumbers,
        projectLines:editNumbers.map(project_number=>({
         project_number,work_hours:editLines[project_number]?.work_hours||null,
         hourly_rate:editLines[project_number]?.hourly_rate||null,
         travel_hours:editLines[project_number]?.travel_hours||null,
         expenses_amount:editLines[project_number]?.expenses_amount||null
        }))})}>Projectgegevens opslaan</button>
       <button className="button secondary" type="button" onClick={()=>setEditId(null)}>Annuleren</button></div>
     </div>}
    <InvoiceHistoryPanel input={{id:inv.id,crew_member_id:inv.crew_member_id,supplier_id:inv.supplier_id,invoice_number:inv.invoice_number,total_amount:inv.total_amount,project_numbers:editId===inv.id&&editValid?editNumbers:inv.project_numbers}} revision={inv.status+'|'+(inv.approved_first_by||'')}/>
    {hasOwnApproval(inv,currentUserId)&&<div className="invoiceOwnApproval" role="status"><CheckCircle2 size={16}/> Jouw akkoord is opgeslagen.{!second?' Wacht op '+(names.get(approverIds.find(id=>id!==currentUserId)||'')||'de andere goedkeurder')+'.':forwarding?' Verzending controleren.':''}</div>}
    <div className="invoiceApprovalSteps">
     {approverIds.filter(Boolean).map((id,i)=>{
      const completed=first===id||second===id;
      return <div className={'invoiceApprovalStep '+(completed?'complete':'')} key={i}>
       {completed?<CheckCircle2 size={17}/>:<Clock3 size={17}/>}
       <div><strong>{i+1}e goedkeurder</strong><span>{names.get(id)||'Account onbekend'} — {completed?'Goedgekeurd':'Wacht op akkoord'}</span></div>
      </div>;
     })}
    </div>
    {forwarding&&<div className="invoiceApprovalWarning"><AlertTriangle size={17}/><span>{inv.forward_error||'Beide akkoorden zijn vastgelegd, maar doorsturen is nog niet bevestigd. Controleer de boekhoudmailbox.'}</span></div>}
    {approved&&<p className="invoiceApprovalForward"><MailCheck size={16}/> PDF doorgestuurd naar {inv.forward_to}.</p>}
    {allowed&&(hasWarnings||hasDifferences)&&<div className={(hasDifferences?'invoiceProcessMessage error':'invoiceApprovalWarning')+' invoiceApprovalCompactNotice'} role="note">
      <AlertTriangle size={16}/><div><strong>{hasDifferences?'Afwijking — bevestiging vereist':'Controle onvolledig · goedkeuren mogelijk'}</strong>
       <ul style={{margin:'4px 0 0',paddingLeft:18}}>{[...approvalReview.differences,...approvalReview.warnings].map((message,i)=><li key={i}>{message}</li>)}</ul>
      </div>
    </div>}
    <div className="invoiceApprovalActions">
     <InvoiceBookOtherActions bookMode={book.active}>{!book.active&&inv.extraction_id&&<button className="button secondary" type="button" onClick={()=>setPreview({id:inv.extraction_id!,number:inv.invoice_number})}>PDF bekijken</button>}
     {canEdit&&editId!==inv.id&&<button className="button secondary" type="button" onClick={()=>startEdit(inv)}>Gegevens aanpassen</button>}
     {supplierInvoice&&canManage&&(!book.active||!bookReadOnly)&&<Link className="button secondary"
      href={inv.billing_item_id?'/planning/billing/'+encodeURIComponent(inv.billing_item_id):'/planning/billing?supplierInvoice='+encodeURIComponent(inv.id)} target="_blank" rel="noopener noreferrer">
      {inv.billing_item_id?'Gekoppeld aan facturatie':'Koppelen aan handmatige factuur'}
     </Link>}</InvoiceBookOtherActions>
     <InvoiceBookActions bookMode={book.active}>{allowed&&<button className="button orange" type="button" disabled={Boolean(saving)||editId===inv.id}
      onClick={()=>{
       // The server returns the current combined planning and report deviations in one confirmation.
       void post(inv.id,'/api/crew/admin/invoices/'+inv.id+'/approve');
      }}>
      {saving===inv.id?'Verwerken…':first?'Akkoord & doorsturen':book.active?'Goedkeuren & volgende':'Factuur goedkeuren (1/2)'}
     </button>}</InvoiceBookActions>
     {canManage&&['received','in_review'].includes(inv.status)&&!canDecline&&
      <span className="invoiceApprovalInlineReason" title="Niet toegestaan met deze rechten of factuurstatus.">
       Afkeuren niet toegestaan met deze rechten of status
      </span>}
     <InvoiceBookOtherActions bookMode={book.active}>{canDecline&&<div className="invoiceDeclineActions">
      {selected===inv.id
       ?<button className="button secondary" type="button" disabled={Boolean(saving)}
         onClick={()=>{setSelected(null);setReason('');setError('')}}>Annuleren</button>
       :<>
        <button className="button secondary" type="button" disabled={Boolean(saving)}
         onClick={()=>{setSelected(inv.id);setDecision('reject');setReason('');setError('')}}>Afkeuren</button>
        {!supplierInvoice&&<button className="button secondary" type="button" disabled={Boolean(saving)}
         onClick={()=>{setSelected(inv.id);setDecision('correct');setReason('');setError('')}}>Correctie aanvragen</button>}
       </>}
      </div>}</InvoiceBookOtherActions>
    </div>
    {allowed&&approvalConfirm?.id===inv.id&&<div className="invoiceDecisionOverlay" role="dialog" aria-modal="true" aria-label={'Afwijkingen bevestigen: '+inv.invoice_number}>
     <div className="invoiceApprovalCorrection">
      {error&&<p className="invoiceProcessMessage error" role="alert">{error}</p>}
      <strong>Goedkeuren ondanks afwijkingen</strong>
      <p>Factuur {inv.invoice_number} · {inv.name}</p>
      <ul className="invoiceProcessMessage error" style={{paddingLeft:24}}>{approvalConfirm.differences.map((message,i)=><li key={i}>{message}</li>)}</ul>
      {approvalConfirm.warnings.length>0&&<div className="invoiceApprovalWarning"><div><strong>Daarnaast niet volledig controleerbaar:</strong><ul style={{paddingLeft:18}}>{approvalConfirm.warnings.map((message,i)=><li key={i}>{message}</li>)}</ul></div></div>}
      <p>Bevestig alleen als je de afwijkingen zelf hebt gecontroleerd. De bevestiging wordt vastgelegd bij jouw akkoord. {first?'Dit is het tweede akkoord; de PDF wordt doorgestuurd.':'Een tweede goedkeurder blijft verplicht.'}</p>
      <div className="invoiceDecisionButtons">
       <button className="button secondary" type="button" disabled={Boolean(saving)} onClick={()=>{setApprovalConfirm(null);setError('')}}>Annuleren</button>
       <button className="button orange" type="button" disabled={Boolean(saving)} onClick={()=>void post(inv.id,'/api/crew/admin/invoices/'+inv.id+'/approve',{confirmedDifferences:approvalConfirm.differences})}>{saving===inv.id?'Verwerken…':'Afwijkingen bevestigen & goedkeuren'}</button>
      </div>
     </div>
    </div>}
    {canDecline&&selected===inv.id&&<div className="invoiceDecisionOverlay" role="dialog" aria-modal="true" aria-label={'Afkeuren of corrigeren: '+inv.invoice_number}>
     <div className="invoiceApprovalCorrection">
     {error&&<p className="invoiceProcessMessage error" role="alert">{error}</p>}
     <strong>{decision==='reject'?'Factuur afkeuren':'Correctie aanvragen bij de bartender'}</strong>
     <label htmlFor={'reason-'+inv.id}>{decision==='reject'?'Reden (optioneel)':'Wat moet de bartender aanpassen?'}</label>
     <textarea autoFocus minLength={decision==='reject'?undefined:8} id={'reason-'+inv.id} className="input" rows={2} maxLength={1500} value={reason}
      onChange={e=>setReason(e.target.value)}
      placeholder={decision==='reject'?'Niet verplicht':'Welke uren, tarieven of onkosten moeten worden gecorrigeerd?'}/>
     <div className="invoiceApprovalCorrectionFoot">
      <small>{decision==='reject'?'Afkeuren zonder reden is toegestaan; de factuur gaat naar het archief.':
       reason.trim().length<8?'Beschrijf de correctie in minimaal 8 tekens.':
       'De bartender ontvangt een correctiemail; het eerdere akkoord vervalt.'}</small>
      <div className="invoiceDecisionButtons">
       <button className="button secondary" type="button" disabled={Boolean(saving)}
        onClick={()=>{setSelected(null);setReason('');setError('')}}>Annuleren</button>
      <button className="button orange" type="button"
       disabled={Boolean(saving)||(decision==='correct'&&reason.trim().length<8)}
       onClick={()=>void post(inv.id,'/api/crew/admin/invoices/'+inv.id+(decision==='reject'?'/reject':'/request-correction'),{reason:reason.trim()})}>{saving===inv.id?'Verwerken…':decision==='reject'?'Afkeuring bevestigen':'Correctiemail versturen'}</button>
      </div>
     </div>
    </div></div>}
    </div>}
   </section>;
  })}
  {preview&&<div className="invoicePdfOverlay" role="dialog" aria-modal="true" aria-label={'Factuur: '+preview.number}>
    <div className="invoicePdfDialog"><div className="invoicePdfDialogHeader"><strong>Factuur {preview.number}</strong>
      <div><a className="button secondary" href={'/api/crew/admin/invoice-extraction/'+preview.id+'/pdf'} target="_blank" rel="noopener noreferrer">Open in nieuw tabblad</a>
      <button type="button" className="button secondary" onClick={()=>setPreview(null)}>Sluiten</button></div></div>
      <iframe title={'Factuur: '+preview.number} className="invoicePdfFrame" src={'/api/crew/admin/invoice-extraction/'+preview.id+'/pdf'}/>
    </div>
  </div>}
 </div>;
 if(book.active)return <InvoiceBookFrame book={book} busy={Boolean(saving)} readOnly={bookReadOnly} title={bookCurrent?bookCurrent.name+' · '+bookCurrent.invoice_number:'Goedkeuringsronde'} pdfUrl={bookCurrent?.extraction_id?'/api/crew/admin/invoice-extraction/'+encodeURIComponent(bookCurrent.extraction_id)+'/pdf':null}>
  {bookCurrent?content:<p className="invoiceBookNoPdf">Deze factuur is inmiddels verwerkt of niet meer beschikbaar. Ga naar de volgende.</p>}
 </InvoiceBookFrame>;
 return content;
}
