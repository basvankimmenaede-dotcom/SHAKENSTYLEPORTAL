'use client';
import Link from 'next/link';
import {useEffect,useState} from 'react';
import {useRouter} from 'next/navigation';
import {CheckCircle2,Clock3,MailCheck,AlertTriangle,ChevronDown} from 'lucide-react';
import InvoiceShiftComparison from '@/components/InvoiceShiftComparison';
import type {InvoiceCheck} from '@/lib/invoice-shift-comparison';
import {crewInvoiceHoursBlockReason,canManuallyApproveMissingCrewEvidence} from '@/lib/invoice-shift-comparison';
import {canDeclineInvoice} from '@/lib/invoice-decision';
import {INVOICE_COST_CATEGORY_LABELS,type InvoiceCostCategory} from '@/lib/invoice-suppliers';

type Invoice={
 id:string;extraction_id:string|null;supplier_id:string|null;billing_item_id:string|null;cost_category:string|null;invoice_number:string;name:string;total_amount:number|null;status:string;
 correction_reason:string|null;created_at:string;approved_first_by:string|null;approved_second_by:string|null;
 project_numbers:string[];project_lines:{project_number:string;work_hours:number|null;hourly_rate?:number|null;travel_hours:number|null;expenses_amount:number|null}[];
 approval_policy_one:string|null;approval_policy_two:string|null;forward_to:string|null;
 forwarded_at:string|null;forward_attempted_at:string|null;forward_error:string|null;
};
type Approver={id:string;full_name:string};
export default function CrewInvoiceAdminList({invoices,canManage,currentUserId,approvers,configuredOne,configuredTwo,configuredForwardTo,comparisons,highlightedInvoiceId}:{
 invoices:Invoice[];canManage:boolean;currentUserId:string;approvers:Approver[];
 configuredOne:string;configuredTwo:string;configuredForwardTo:string;comparisons:Record<string,InvoiceCheck>;highlightedInvoiceId?:string|null;
}){
 const [expanded,setExpanded]=useState<string|null>(highlightedInvoiceId&&invoices.some(i=>i.id===highlightedInvoiceId)?highlightedInvoiceId:null);
 const [selected,setSelected]=useState<string|null>(null);
 const [decision,setDecision]=useState<'reject'|'correct'>('correct');
 const [reason,setReason]=useState('');
 const [error,setError]=useState('');
 const [saving,setSaving]=useState<string|null>(null);
 const [notice,setNotice]=useState('');
 const [hiddenIds,setHiddenIds]=useState<Set<string>>(()=>new Set());
 const [manualApprovalId,setManualApprovalId]=useState<string|null>(null);
 const [manualConfirmed,setManualConfirmed]=useState(false);
 const [manualNote,setManualNote]=useState('');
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
  setSelected(null);setEditId(null);setReason('');
  setManualApprovalId(null);setManualConfirmed(false);setManualNote('');
 };
 const labels:Record<string,string>={
  received:'Ontvangen',in_review:'In behandeling',correction_sending:'Correctiemail controleren',
  correction_needed:'Correctie nodig',rejected:'Afgekeurd',approved:'Goedgekeurd'
 };
 const names=new Map(approvers.map(a=>[a.id,a.full_name]));
 const ready=Boolean(configuredOne&&configuredTwo&&configuredOne!==configuredTwo&&configuredForwardTo);
 async function post(id:string,url:string,payload:Record<string,unknown>={}){
  if(!canManage||saving)return;
  setSaving(id);setError('');setNotice('');
  try{
   const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify(payload)});
   const contentType=response.headers.get('content-type')||'';
   const result=contentType.includes('application/json')?await response.json():{error:'Er is een serverfout opgetreden. Vernieuw het overzicht.'};
   if(!response.ok)throw Error(result.error||'Verzenden mislukt.');
   setSelected(null);setReason('');setDecision('correct');
   setManualApprovalId(null);setManualConfirmed(false);setManualNote('');
   if(!url.endsWith('/project-review'))setExpanded(null);
   setNotice(result.message||'Verwerkt.');
   if(url.endsWith('/reject')||url.endsWith('/request-correction')){
    setHiddenIds(previous=>new Set(previous).add(id));
   }else router.refresh();
  }catch(e){setError(e instanceof Error?e.message:'Actie mislukt.');}
  finally{setSaving(null);}
 }
 const visibleInvoices=invoices.filter(inv=>!hiddenIds.has(inv.id));
 if(!visibleInvoices.length)return <p className="invoiceQueueEmpty">Geen openstaande facturen</p>;
 return <div className="stack">
  {(error||notice)&&<p className={'invoiceProcessMessage '+(error?'error':'success')} role={error?'alert':'status'}>{error||notice}</p>}
  {!ready&&<div className="notice">Stel eerst twee goedkeurders en het boekhoudadres in bij <Link href="/planning/instellingen/factuurverwerking">Factuurverwerking</Link>.</div>}
  {visibleInvoices.map(inv=>{
   const first=inv.approved_first_by,second=inv.approved_second_by;
   const approverIds=[inv.approval_policy_one||configuredOne,inv.approval_policy_two||configuredTwo];
   const allowed=canManage&&ready&&approverIds.includes(currentUserId)&&currentUserId!==first&&!second&&!inv.forward_attempted_at
     &&['received','in_review'].includes(inv.status);
   const canDecline=canDeclineInvoice(inv,currentUserId,canManage,configuredOne,configuredTwo);
   const forwarding=Boolean(second&&!inv.forwarded_at);
   const approved=inv.status==='approved'&&Boolean(inv.forwarded_at);
   const supplierInvoice=Boolean(inv.supplier_id);
   const review=comparisons[inv.id]||{status:'unverified' as const,projects:[]};
   const shiftHoursBlock=supplierInvoice?null:crewInvoiceHoursBlockReason(review);
   const mayReviewManually=allowed&&Boolean(shiftHoursBlock)&&!supplierInvoice&&
    canManuallyApproveMissingCrewEvidence(review);
   const canEdit=canManage&&['received','in_review'].includes(inv.status)&&!first&&!second&&!inv.forward_attempted_at;
   const rateNeedsAttention=review.projects.some(p=>p.rateStatus&&p.rateStatus!=='match'&&p.rateStatus!=='not_checked');
   const priorInvoiceExists=review.projects.some(p=>Boolean(p.previousInvoiceClaims?.length));
   const provenDifference=review.projects.some(p=>p.rateStatus==='difference'
    ||(p.cumulativeOverbilledHours||0)>0.05
    ||(p.status==='difference'&&p.plannedShifts>0&&p.submittedShifts>=p.plannedShifts));
   const missingEvidence=review.projects.some(p=>p.status==='missing_assignment'
    ||p.status==='missing_report'||p.projectId===null
    ||p.rateStatus==='not_registered'||p.rateStatus==='missing_invoice_rate');
   const needsAttention=!supplierInvoice&&(provenDifference||missingEvidence||rateNeedsAttention||priorInvoiceExists);
   const comparisonLabel=supplierInvoice?'Leverancier':provenDifference?'Afwijking':
    missingEvidence?'Rapport / tarief ontbreekt':priorInvoiceExists?'Eerder gefactureerd':
    rateNeedsAttention?'Tarief controleren':
    review.status==='match'?'Uren & tarief kloppen':'Controle nodig';
   const expandedNow=expanded===inv.id;
   return <section key={inv.id} id={'invoice-'+inv.id}
        className={'card invoiceApprovalCard invoiceApprovalCompact '+(highlightedInvoiceId===inv.id?'invoiceFocused':'')}>
    <button className="invoiceCompactToggle" type="button" aria-expanded={expandedNow}
     aria-controls={expandedNow?'invoice-details-'+inv.id:undefined} onClick={()=>toggleInvoice(inv.id)}>
     <span className="invoiceCompactIdentity"><strong>{inv.name}</strong>
      <span>{inv.invoice_number} · {(inv.project_numbers||[]).length?(inv.project_numbers||[]).map(n=>'#'+n).join(' · '):'Geen projectnummer'}</span>
     </span>
     <span className="invoiceCompactAmount">{inv.total_amount===null?'Bedrag onbekend':Number(inv.total_amount).toLocaleString('nl-NL',{style:'currency',currency:'EUR'})}</span>
     <span className="invoiceCompactFlags">
      <span className={'invoiceCompactComparison '+(
     provenDifference?'danger':needsAttention?'attention':review.status==='match'?'match':'')}>{comparisonLabel}</span>
      <span className="invoiceCompactProgress">{second?'2/2 akkoord':first?'1/2 akkoord':'0/2 akkoord'}</span>
      {(forwarding||inv.status==='correction_sending'||inv.status==='correction_needed')&&
       <span className="invoiceCompactState">{forwarding?'Verzending controleren':labels[inv.status]}</span>}
     </span>
     <ChevronDown className={'invoiceCompactChevron '+(expandedNow?'open':'')} size={18}/>
    </button>
    {expandedNow&&<div id={'invoice-details-'+inv.id} className="invoiceCompactDetails">
    {inv.correction_reason&&<p className="muted">Correctiereden: {inv.correction_reason}</p>}
    {supplierInvoice?<div className="invoiceSupplierCompact">
      <strong>Leverancier · {INVOICE_COST_CATEGORY_LABELS[inv.cost_category as InvoiceCostCategory]||'Overig'}</strong>
      <span>{(inv.project_numbers||[]).length?(inv.project_numbers||[]).map(n=>'#'+n).join(' · '):'Algemene kosten'} · Geen shiftrapport nodig</span>
     </div>:<InvoiceShiftComparison comparison={review}/>} 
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
    <div className="invoiceApprovalActions">
     {inv.extraction_id&&<button className="button secondary" type="button" onClick={()=>setPreview({id:inv.extraction_id!,number:inv.invoice_number})}>PDF bekijken</button>}
     {canEdit&&editId!==inv.id&&<button className="button secondary" type="button" onClick={()=>startEdit(inv)}>Gegevens aanpassen</button>}
     {supplierInvoice&&canManage&&<Link className="button secondary"
      href={inv.billing_item_id?'/planning/billing':'/planning/billing?supplierInvoice='+encodeURIComponent(inv.id)}>
      {inv.billing_item_id?'Gekoppeld aan facturatie':'Koppelen aan handmatige factuur'}
     </Link>}
     {allowed&&shiftHoursBlock&&<span className="invoiceApprovalInlineReason" title={shiftHoursBlock}><AlertTriangle size={14}/><span>{shiftHoursBlock}</span></span>}
     {allowed&&<button className="button orange" type="button" disabled={Boolean(saving)||(Boolean(shiftHoursBlock)&&!mayReviewManually)}
      onClick={()=>{
       if(mayReviewManually){setManualApprovalId(inv.id);setManualConfirmed(false);setManualNote('');setError('');}
       else void post(inv.id,'/api/crew/admin/invoices/'+inv.id+'/approve');
      }}>
      {saving===inv.id?'Verwerken…':mayReviewManually?'Handmatig goedkeuren':first?'Tweede akkoord & doorsturen':'Factuur goedkeuren (1/2)'}
     </button>}
     {canManage&&['received','in_review'].includes(inv.status)&&!canDecline&&
      <span className="invoiceApprovalInlineReason" title="Niet toegestaan met deze rechten of factuurstatus.">
       Afkeuren niet toegestaan met deze rechten of status
      </span>}
     {canDecline&&<div className="invoiceDeclineActions">
      {selected===inv.id
       ?<button className="button secondary" type="button" disabled={Boolean(saving)}
         onClick={()=>{setSelected(null);setReason('');setError('')}}>Annuleren</button>
       :<>
        <button className="button secondary" type="button" disabled={Boolean(saving)}
         onClick={()=>{setSelected(inv.id);setDecision('reject');setReason('');setError('')}}>Afkeuren</button>
        {!supplierInvoice&&<button className="button secondary" type="button" disabled={Boolean(saving)}
         onClick={()=>{setSelected(inv.id);setDecision('correct');setReason('');setError('')}}>Correctie aanvragen</button>}
       </>}
      </div>}
    </div>
    {manualApprovalId===inv.id&&mayReviewManually&&<div className="invoiceDecisionOverlay" role="dialog" aria-modal="true" aria-label={'Handmatige goedkeuring factuur '+inv.invoice_number}>
      <div className="invoiceApprovalCorrection invoiceManualApprovalDialog">
       <strong>Factuur {inv.invoice_number} handmatig goedkeuren</strong>
       <p className="invoiceManualApprovalReason"><AlertTriangle size={17}/>{shiftHoursBlock}</p>
       <p>Deze factuur kan niet automatisch op shiftrapporten worden gecontroleerd. Bevestig alleen als je de originele PDF, uren en kosten zelf hebt gecontroleerd. De tweede goedkeurder moet dit apart bevestigen.</p>
       <label className="invoiceManualConfirm">
        <input type="checkbox" checked={manualConfirmed} onChange={event=>setManualConfirmed(event.target.checked)}/>
        <span>Ik heb de factuur en de gefactureerde uren handmatig gecontroleerd.</span>
       </label>
       <label className="invoiceManualNoteLabel">Toelichting (optioneel)
        <textarea className="input" rows={2} maxLength={500} placeholder="Bijv. uren telefonisch bevestigd bij projectleider" value={manualNote} onChange={event=>setManualNote(event.target.value)}/>
       </label>
       {error&&<p className="invoiceProcessMessage error" role="alert">{error}</p>}
       <div className="invoiceDecisionButtons">
        <button type="button" className="button secondary" disabled={Boolean(saving)}
         onClick={()=>{setManualApprovalId(null);setManualConfirmed(false);setManualNote('');}}>Annuleren</button>
        <button type="button" className="button orange" disabled={Boolean(saving)||!manualConfirmed}
         onClick={()=>void post(inv.id,'/api/crew/admin/invoices/'+inv.id+'/approve',
          {manualReviewConfirmed:true,manualReviewNote:manualNote.trim()})}>
         {saving===inv.id?'Verwerken…':first?'Tweede akkoord vastleggen':'Eerste akkoord vastleggen'}
        </button>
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
}
