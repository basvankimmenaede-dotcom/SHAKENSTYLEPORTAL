'use client';
import {useEffect,useState} from 'react';
import {AlertTriangle,CheckCircle2,ExternalLink} from 'lucide-react';
import {historyInvoiceUrl,historyWarning,type InvoiceHistoryInput,type InvoiceHistoryMatch} from '@/lib/invoice-history';
const labels:Record<string,string>={approved:'Goedgekeurd',rejected:'Afgekeurd',received:'Ontvangen',in_review:'In behandeling',correction_needed:'Correctie nodig',correction_sending:'Correctie in behandeling'};
export default function InvoiceHistoryPanel({input,revision,onMatches}:{input:InvoiceHistoryInput;revision?:string;onMatches?:(matches:InvoiceHistoryMatch[]|null)=>void}){
 const key=JSON.stringify(input);const party=input.crew_member_id||input.supplier_id;
 const [result,setResult]=useState<{key:string;matches:InvoiceHistoryMatch[];error?:string}|null>(null);
 useEffect(()=>{
  if(!party){onMatches?.(null);return;}
  const controller=new AbortController();onMatches?.(null);
  const timer=window.setTimeout(async()=>{
   try{
    const response=await fetch('/api/crew/admin/invoice-history',{method:'POST',headers:{'Content-Type':'application/json'},body:key,signal:controller.signal});
    const data=await response.json();if(!response.ok)throw Error(data.error||'Historie niet beschikbaar.');
    if(controller.signal.aborted)return;
    const matches=Array.isArray(data.matches)?data.matches:[];setResult({key,matches});onMatches?.(matches);
   }catch(error){if(!controller.signal.aborted){setResult({key,matches:[],error:error instanceof Error?error.message:'Historie niet beschikbaar.'});onMatches?.(null);}}
  },200);
  return ()=>{window.clearTimeout(timer);controller.abort();};
 },[key,party,revision,onMatches]);
 const current=result?.key===key?result:null;
 const clear=Boolean(party&&current&&!current.error&&!current.matches.length);
 if(clear)return <section className="invoiceHistoryPanel invoiceHistoryPanelClear" aria-label="Factuurhistorie"><strong>Factuurhistorie</strong><p className="invoiceHistoryClear" title="Geen eerdere factuur met hetzelfde nummer, project of bedrag gevonden."><CheckCircle2 size={15}/> Geen overeenkomsten</p></section>;
 return <section className="invoiceHistoryPanel" aria-label="Factuurhistorie">
  <header><strong>Factuurhistorie</strong><small>Zelfde afzender</small></header>
  {!party?<p className="invoiceHistoryWarning">Kies eerst de bartender of leverancier.</p>:!current?<p role="status">Historie controleren…</p>:current.error?<p className="invoiceHistoryWarning" role="alert">{current.error}</p>:!current.matches.length?
   <p className="invoiceHistoryClear"><CheckCircle2 size={16}/> Geen eerdere factuur met hetzelfde nummer, project of bedrag gevonden.</p>:
   <><p className="invoiceHistoryWarning"><AlertTriangle size={16}/> {current.matches.length} eerdere {current.matches.length===1?'factuur':'facturen'} met overeenkomsten. Dit is geen automatische afkeuring.</p>
    <div className="invoiceHistoryRows">{current.matches.map(m=><div key={m.id} className={'invoiceHistoryRow '+(m.sameNumber&&m.status!=='rejected'?'danger':'warning')}>
     <div><strong>{historyWarning(m)}</strong><small>{m.invoiceNumber||'Nummer onbekend'} · {m.invoiceDate?new Date(m.invoiceDate+'T12:00:00').toLocaleDateString('nl-NL'):'Datum onbekend'} · {m.amount===null?'Bedrag onbekend':m.amount.toLocaleString('nl-NL',{style:'currency',currency:'EUR'})} · {labels[m.status]||m.status}</small>
      <small>{m.projects.length?m.projects.map(n=>'#'+n).join(' · '):'Geen projectnummer'}{m.workHours!==null?' · '+m.workHours.toLocaleString('nl-NL')+' uur op dezelfde projecten':''}</small></div>
     <a className="invoiceHistoryLink" href={historyInvoiceUrl(m)} target="_blank" rel="noopener noreferrer" title="Eerdere factuur bekijken (nieuw tabblad)"><ExternalLink size={16}/><span>Bekijk</span></a>
    </div>)}</div></>}
 </section>;
}
