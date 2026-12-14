'use client';
import {useEffect,useState} from 'react';
import {CalendarClock,RefreshCw} from 'lucide-react';
import type {RentmanInvoiceProject} from '@/lib/invoice-rentman-planning';
const dt=new Intl.DateTimeFormat('nl-NL',{timeZone:'Europe/Amsterdam',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const formatted=(value:string|null)=>value?dt.format(new Date(value)):'Onbekend';
const duration=(m:number)=>Math.floor(m/60)+' u'+(m%60?' '+m%60+' min':'');
export default function InvoiceRentmanPlanning({memberId,projectNumbers,invoiceHours}:{memberId:string|null;projectNumbers:string[];invoiceHours:Record<string,string|number|null>}){
 const key=JSON.stringify({memberId,projectNumbers});
 const [revision,setRevision]=useState(0);
 const [data,setData]=useState<{key:string;revision:number;projects?:RentmanInvoiceProject[];error?:string}|null>(null);
 useEffect(()=>{
  if(!memberId||!projectNumbers.length)return;
  const controller=new AbortController();
  const timer=window.setTimeout(async()=>{
   try{const response=await fetch('/api/crew/admin/invoice-planning',{method:'POST',headers:{'Content-Type':'application/json'},body:key,signal:controller.signal});
    const result=await response.json();if(!response.ok)throw Error(result.error||'Planning niet beschikbaar.');
    if(!controller.signal.aborted)setData({key,revision,projects:result.projects});
   }catch(error){if(!controller.signal.aborted)setData({key,revision,error:error instanceof Error?error.message:'Planning niet beschikbaar.'});}
  },250);
  return()=>{window.clearTimeout(timer);controller.abort();};
 // key captures the selected bartender and all project numbers.
 },[key,revision,memberId,projectNumbers.length]);
 const current=data?.key===key&&data.revision===revision?data:null;
 return <section className="invoiceRentmanPlanning" aria-label="Rentman-planning">
  <header><strong><CalendarClock size={17} style={{verticalAlign:'middle',marginRight:6}}/>Geplande tijden · Rentman</strong><button className="button secondary" type="button" disabled={!memberId||!projectNumbers.length} onClick={()=>setRevision(n=>n+1)}><RefreshCw size={14}/> Vernieuwen</button></header>
  {!memberId||!projectNumbers.length?<p>Selecteer de bartender en een projectnummer om de persoonlijke planning te zien.</p>:!current?<p role="status">Rentman-planning ophalen…</p>:current.error?<p className="invoiceRentmanWarning" role="alert">{current.error}</p>:current.projects?.map(project=>{
   const minutes=project.shifts.length&&project.shifts.every(s=>s.minutes!==null)?project.shifts.reduce((sum,s)=>sum+(s.minutes||0),0):null;
   const claim=invoiceHours[project.number];const billed=claim!==null&&claim!==undefined&&claim!==''&&Number.isFinite(Number(claim))?Number(claim):null;
   const delta=minutes!==null&&billed!==null?Math.round(billed*60)-minutes:null;
   return <div key={project.number} className="invoiceRentmanProject">
    <strong>#{project.number}{project.name?' · '+project.name:''}</strong>
    {project.status!=='ok'?<p className="invoiceRentmanWarning">{project.status==='unknown_project'?'Project niet eenduidig gekoppeld aan Rentman.':'Planning tijdelijk niet beschikbaar.'}</p>:!project.shifts.length?<p className="invoiceRentmanWarning">Geen persoonlijke dienst gevonden in Rentman voor deze bartender.</p>:<>
     {project.shifts.map(s=><div className="invoiceRentmanGrid" key={s.id}><span><small>Functie</small><strong>{s.role}</strong></span><span><small>Gepland vanaf</small><strong>{formatted(s.startsAt)}</strong></span><span><small>Gepland tot</small><strong>{formatted(s.endsAt)}</strong></span><span><small>Duur</small><strong>{s.minutes===null?'Onbekend':duration(s.minutes)}</strong></span></div>)}
     <div className="invoiceRentmanTotals"><span>Planning: <strong>{minutes===null?'Onbekend':duration(minutes)}</strong></span><span>Factuur: <strong>{billed===null?'Onbekend':duration(Math.round(billed*60))}</strong></span>{delta!==null&&<span className={Math.abs(delta)>0?'invoiceRentmanWarning':undefined}>Verschil factuur − planning: <strong>{delta>0?'+':delta<0?'−':''}{duration(Math.abs(delta))}</strong></span>}</div>
    </>}
   </div>;
  })}
  <p>Persoonlijke geplande tijden, inclusief eventuele reistijd. Geen bewijs van gewerkte uren; de shiftrapportcontrole en goedkeuringsregels blijven afzonderlijk gelden.</p>
 </section>;
}
