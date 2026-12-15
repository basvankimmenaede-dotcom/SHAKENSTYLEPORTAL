'use client';
import {useEffect,useState} from 'react';
import {CalendarClock,RefreshCw,CheckCircle2,XCircle,AlertTriangle} from 'lucide-react';
import {invoicePlanningEvidence,type RentmanInvoiceProject} from '@/lib/invoice-rentman-planning';
import {compareInvoiceRate,type CrewRateResolution,type InvoiceCheck} from '@/lib/invoice-shift-comparison';
import InvoiceRateSummary from './InvoiceRateSummary';
import InvoiceShiftComparison from './InvoiceShiftComparison';
const dt=new Intl.DateTimeFormat('nl-NL',{timeZone:'Europe/Amsterdam',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const formatted=(value:string|null)=>value?dt.format(new Date(value)):'Onbekend';
const shortDt=new Intl.DateTimeFormat('nl-NL',{timeZone:'Europe/Amsterdam',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const shortDate=(value:string|null)=>value?shortDt.format(new Date(value)):'Onbekend';
const duration=(m:number)=>Math.floor(m/60)+' u'+(m%60?' '+m%60+' min':'');
export default function InvoiceRentmanPlanning({memberId,projectNumbers,invoiceHours,invoiceRates,comparison}:{memberId:string|null;projectNumbers:string[];invoiceHours:Record<string,string|number|null>;invoiceRates:Record<string,string|number|null|undefined>;comparison?:InvoiceCheck}){
 const key=JSON.stringify({memberId,projectNumbers});
 const [revision,setRevision]=useState(0);
 const [data,setData]=useState<{key:string;revision:number;projects?:RentmanInvoiceProject[];rateAgreements?:Record<string,CrewRateResolution>|null;error?:string}|null>(null);
 useEffect(()=>{
  if(!memberId||!projectNumbers.length)return;
  const controller=new AbortController();
  const timer=window.setTimeout(async()=>{
   try{const response=await fetch('/api/crew/admin/invoice-planning',{method:'POST',headers:{'Content-Type':'application/json'},body:key,signal:controller.signal});
    const result=await response.json();if(!response.ok)throw Error(result.error||'Planning niet beschikbaar.');
    if(!controller.signal.aborted)setData({key,revision,projects:result.projects,rateAgreements:result.rateAgreements});
   }catch(error){if(!controller.signal.aborted)setData({key,revision,error:error instanceof Error?error.message:'Planning niet beschikbaar.'});}
  },250);
  return()=>{window.clearTimeout(timer);controller.abort();};
 // key captures the selected bartender and all project numbers.
 },[key,revision,memberId,projectNumbers.length]);
 const current=data?.key===key&&data.revision===revision?data:null;
 const updatedComparison=comparison?{...comparison,projects:comparison.projects.map(p=>{const agreed=current?.rateAgreements?.[p.projectNumber];return agreed?{...p,...compareInvoiceRate(agreed,invoiceRates[p.projectNumber])}:p;})}:undefined;
 const reportByNumber=new Map((updatedComparison?.projects||[]).map(p=>[p.projectNumber,p]));
 const liveByNumber=new Map((current?.projects||[]).map(p=>[p.number,p]));
 const numbers=[...new Set(projectNumbers)];
 const loading=Boolean(memberId&&numbers.length&&!current);
 return <section className="invoiceRentmanPlanning invoiceUnifiedProjectControl" aria-label="Projectcontrole">
  <header><strong><CalendarClock size={16}/> Projectcontrole</strong><button className="button secondary invoiceIconButton invoicePlanningRefresh" type="button" aria-label="Rentman-planning vernieuwen" title="Rentman-planning vernieuwen" disabled={!memberId||!numbers.length||loading} onClick={()=>setRevision(n=>n+1)}><RefreshCw size={15}/></button></header>
  {!memberId||!numbers.length?<p>Selecteer een bartender en projectnummer.</p>:numbers.map(number=>{
   const live=liveByNumber.get(number),report=reportByNumber.get(number);
   const shifts=live?.status==='ok'?live.shifts:[];
   const evidence=invoicePlanningEvidence(live);
   const agreement=current?.rateAgreements?.[number];
   const rateCheck=agreement?compareInvoiceRate(agreement,invoiceRates[number]):null;
   const minutes=shifts.length&&shifts.every(s=>s.minutes!==null)?shifts.reduce((sum,s)=>sum+(s.minutes||0),0):null;
   const claim=invoiceHours[number];const billed=claim!==null&&claim!==undefined&&claim!==''&&Number.isFinite(Number(claim))?Number(claim):null;
   const delta=minutes!==null&&billed!==null?Math.round(billed*60)-minutes:null;
   const reportComplete=Boolean(report&&report.plannedShifts>0&&report.submittedShifts>=report.plannedShifts);
   const reportDifference=reportComplete?report?.differenceHours??null:null;
   const reportStatus=!report?'Niet gecontroleerd':!report.submittedShifts?'Ontbreekt':reportComplete?'Ingediend':report.submittedShifts+'/'+report.plannedShifts+' ingediend';
   return <div key={number} className="invoiceRentmanProject">
    <div className="invoiceProjectHeading"><strong>#{number}{live?.name||report?.projectName?' · '+(live?.name||report?.projectName):''}</strong>
     <span className={'invoicePlanningEvidence invoicePlanningEvidence--'+evidence} role="status">{evidence==='planned'?<><CheckCircle2 size={14}/> Bartender ingepland</>:evidence==='not_planned'?<><XCircle size={14}/> Bartender niet ingepland</>:<><AlertTriangle size={14}/> {loading?'Planning controleren…':'Planning niet bevestigd'}</>}</span></div>
    <div className={'invoiceProjectMetrics'+(comparison?'':' invoiceProjectMetricsNoReport')}>
     <span><small>Factuur</small><strong>{billed===null?'—':duration(Math.round(billed*60))}</strong></span>
     <span><small>Rentman</small><strong>{minutes===null?'—':duration(minutes)}</strong></span>
     <span className={delta!==null&&delta!==0?'invoiceRentmanWarning':''}><small>Verschil planning</small><strong>{delta===null?'—':(delta>0?'+':delta<0?'−':'')+duration(Math.abs(delta))}</strong></span>
     {comparison&&<span className={!reportComplete?'invoiceRentmanWarning':reportDifference!==null&&Math.abs(reportDifference)>.05?'invoiceProjectDifference':''}><small>Shiftrapport</small><strong>{report?.submittedShifts?duration(Math.round(report.reportedHours*60)):reportStatus}</strong>{Boolean(report?.submittedShifts)&&!reportComplete&&<small>{reportStatus}</small>}{reportDifference!==null&&Math.abs(reportDifference)>.05&&<small>{reportDifference>0?'+':'−'}{duration(Math.round(Math.abs(reportDifference)*60))} verschil</small>}</span>}
    </div>
    {loading?<p role="status">Rentman-planning ophalen…</p>:current?.error?<p className="invoiceRentmanWarning" role="alert">{current.error}</p>:live?.status!=='ok'?<p className="invoiceRentmanWarning">{live?.status==='unknown_project'?'Project niet eenduidig gekoppeld aan Rentman.':'Planning tijdelijk niet beschikbaar.'}</p>:!shifts.length?<p className="invoiceRentmanWarning">Geen dienst voor deze bartender op dit project gevonden in Rentman. Controleer het projectnummer of een eventuele vervanging.</p>:
     <div className="invoiceProjectShiftRows">{shifts.map(s=><div className="invoiceProjectShiftLine" key={s.id}><span>{s.role}</span><strong title={formatted(s.startsAt)+' – '+formatted(s.endsAt)}>{shortDate(s.startsAt)} – {shortDate(s.endsAt)}</strong><span>{s.minutes===null?'—':duration(s.minutes)}</span></div>)}</div>}
    {rateCheck?<InvoiceRateSummary rate={rateCheck}/>:<p className="invoiceRentmanWarning">{loading?'Tariefafspraak ophalen…':'Tariefafspraak niet live gecontroleerd.'}</p>}
   </div>;
  })}
  {updatedComparison&&<details className="invoiceProjectReportDetails"><summary>Details shiftrapport, tarieven en onkosten</summary><InvoiceShiftComparison comparison={updatedComparison}/></details>}
  <p className="invoiceProjectPlanningNote">Persoonlijke planning live uit Rentman. Geen bewijs van gewerkte uren. Shiftrapporten worden apart gecontroleerd.</p>
 </section>;
}
