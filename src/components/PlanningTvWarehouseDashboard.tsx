
'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle, Folder, Truck, Pause, Play, SkipForward, Maximize } from 'lucide-react';
import { addCalendarDays, amsterdamDateKey } from '@/lib/planning-tv';
import { WAREHOUSE_PAGE_MS, warehousePages, type WarehouseSnapshot } from '@/lib/planning-tv-warehouse';
import styles from './PlanningTvWarehouseDashboard.module.css';

const dateFormat=new Intl.DateTimeFormat('nl-NL',{timeZone:'Europe/Amsterdam',weekday:'short',day:'numeric',month:'short'});
const clock=new Intl.DateTimeFormat('nl-NL',{timeZone:'Europe/Amsterdam',hour:'2-digit',minute:'2-digit'});
const dateLabel=(date:string)=>dateFormat.format(new Date(date.length===10?date+'T12:00:00Z':date));
export default function PlanningTvWarehouseDashboard({initialSnapshot,onSnapshot,onNext}:{initialSnapshot:WarehouseSnapshot|null;onSnapshot:(s:WarehouseSnapshot)=>void;onNext:()=>void}){
 const [snapshot,setSnapshot]=useState(initialSnapshot);
 const [now,setNow]=useState(Date.now);
 const [error,setError]=useState('');
 const [denied,setDenied]=useState(false);
 const [paused,setPaused]=useState(false);
 const [visible,setVisible]=useState(true);
 const [capacity,setCapacity]=useState(12);
 const [index,setIndex]=useState(0);
 const [epoch,setEpoch]=useState(Date.now);
 const [controls,setControls]=useState(true);
 const body=useRef<HTMLDivElement>(null),probe=useRef<HTMLDivElement>(null);
 const controlsTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
 const day=amsterdamDateKey(new Date(now));
 const data=snapshot?.date===day?snapshot:null;
 const pages=useMemo(()=>warehousePages(data?.projects??[],capacity),[data,capacity]);
 const current=Math.min(index,Math.max(0,pages.length-1));
 const page=pages[current];
 const state=useRef({current,count:pages.length});state.current={current,count:pages.length};
 const advance=useCallback(()=>{
  const {current,count}=state.current;
  if(current>=count-1){onNext();return;}
  setIndex(current+1);setEpoch(Date.now());
 },[onNext]);
 const reveal=useCallback(()=>{setControls(true);if(controlsTimer.current)clearTimeout(controlsTimer.current);controlsTimer.current=setTimeout(()=>setControls(false),5000);},[]);
 useEffect(()=>{reveal();return()=>{if(controlsTimer.current)clearTimeout(controlsTimer.current);};},[reveal]);
 useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(timer);},[]);
 useEffect(()=>{const f=()=>{setVisible(!document.hidden);setEpoch(Date.now());};f();document.addEventListener('visibilitychange',f);return()=>document.removeEventListener('visibilitychange',f);},[]);
 useEffect(()=>{setIndex(0);setEpoch(Date.now());},[day]);
 useEffect(()=>{
  if(paused||!visible||denied)return;
  // Wait for one full reading interval after the initial load or an error.
  if(!data&&!error)return;
  const timer=setTimeout(advance,WAREHOUSE_PAGE_MS);return()=>clearTimeout(timer);
 },[epoch,paused,visible,denied,Boolean(data),Boolean(error),advance]);
 useEffect(()=>{
  let disposed=false,running=false,blocked=false;let controller:AbortController|null=null;
  async function refresh(){
   if(disposed||running||blocked)return;
   running=true;controller=new AbortController();
   const timeout=setTimeout(()=>controller?.abort(),55000);
   try{
    const response=await fetch('/api/planning/tv/warehouse',{cache:'no-store',signal:controller.signal});
    if(response.status===401||response.status===403){blocked=true;if(!disposed){setDenied(true);setError('Geen toegang meer. Log opnieuw in.');}return;}
    if(!response.ok)throw new Error('refresh');
    const incoming:WarehouseSnapshot=await response.json();
    if(!Array.isArray(incoming.projects)||incoming.date!==day||!Number.isFinite(Date.parse(incoming.fetchedAt)))throw new Error('snapshot');
    if(!disposed){setSnapshot(incoming);onSnapshot(incoming);setError('');}
   }catch{if(!disposed)setError('Rentman niet actueel · laatste complete gegevens blijven zichtbaar.');}
   finally{clearTimeout(timeout);running=false;}
  }
  void refresh();const t=setInterval(()=>{if(!document.hidden)void refresh();},30000);
  const onVisible=()=>{if(!document.hidden)void refresh();};document.addEventListener('visibilitychange',onVisible);
  return()=>{disposed=true;controller?.abort();clearInterval(t);document.removeEventListener('visibilitychange',onVisible);};
 },[day,onSnapshot]);
 useEffect(()=>{
  const measure=()=>{if(body.current&&probe.current){const h=probe.current.getBoundingClientRect().height;if(h>0)setCapacity(Math.max(2,Math.floor(body.current.clientHeight/h)));}};
  const observer=new ResizeObserver(measure);if(body.current)observer.observe(body.current);if(probe.current)observer.observe(probe.current);measure();
  return()=>observer.disconnect();
 },[Boolean(page)]);
 const stale=!!data&&now-Date.parse(data.fetchedAt)>120000;
 const progress=Math.min(1,Math.max(0,(now-epoch)/WAREHOUSE_PAGE_MS));
 return <main className={styles.screen} onMouseMove={reveal} onPointerDown={reveal} onKeyDown={reveal}>
  <header className={styles.header}><div><div className={styles.brand}>SHAKEN<span>STYLE</span> · MAGAZIJN</div><h1>Nog te pakken</h1></div><div className={styles.period}>{dateLabel(day)} – {dateLabel(addCalendarDays(day,6))}<small>{data?data.projects.length+' projecten':'Rentman laden'}</small></div><strong className={styles.clock} suppressHydrationWarning>{clock.format(new Date(now))}</strong></header>
  <section className={styles.grid}>
   {Array.from({length:4},(_,i)=>{
    const col=page?.columns[i];if(!col)return <div key={'blank'+i} className={styles.emptyColumn}>{i===0&&!page?(data?'Geen projecten in deze 7 dagen':error?'Magazijngegevens niet beschikbaar':'Magazijngegevens worden geladen…'):null}</div>;
    const p=col.project;const ready=p.hasMaterials&&!p.items.length&&!p.issue;
    return <article className={styles.column} key={p.id} data-ready={ready}>
     <div className={styles.projectHeader}>
      <div className={styles.date}>{dateLabel(p.start)}{p.number?' · #'+p.number:''}</div>
      <h2>{p.name}</h2>
      <div className={styles.vehicle}><Truck size="1em"/><span>{p.vehicles.length?p.vehicles.join(' · '):'Geen voertuig gepland'}</span>{p.departure&&<small>{clock.format(new Date(p.departure))}</small>}</div>
      <div className={styles.count}>{p.issue?'Status onbekend':ready?'Alles gepakt':p.hasMaterials?p.items.length+' verschillende items':'Geen pakmateriaal'}{col.parts>1&&col.part<col.parts?' · Deel '+(col.part+1)+'/'+col.parts:''}</div>
     </div>
     <div className={styles.list} ref={i===0?body:undefined}>
      {i===0&&<div ref={probe} className={styles.probe}/>}
      {ready?<div className={styles.ready}><CheckCircle size="2.4em"/>Alles gepakt</div>:p.issue?<div>{p.issue}</div>:!p.hasMaterials?<div className={styles.readyMuted}>Geen pakmateriaal</div>:col.part>=col.parts?<div className={styles.readyMuted}>Alle open items getoond</div>:col.rows.map((r,j)=>r.kind==='folder'?<div className={styles.folderRow} key={j}><Folder size="1em"/><span>{r.name}</span></div>:<div className={styles.itemRow} key={j}><strong>{new Intl.NumberFormat('nl-NL',{maximumFractionDigits:2}).format(r.item.quantity)}×</strong><span>{r.item.name}</span></div>)}
     </div>
    </article>;
   })}
  </section>
  <footer className={styles.footer}><span className={error||stale?styles.warning:''}>{error|| (stale?'Rentman · gegevens ouder dan 2 minuten':data?'Rentman · bijgewerkt '+clock.format(new Date(data.fetchedAt)):'Rentman laden')}{denied&&<a href="/login"> Inloggen</a>}</span><span>Pagina {current+1} / {Math.max(1,pages.length)}</span><div className={styles.progress}><i style={{width:paused?'0%':progress*100+'%'}}/></div></footer>
  <nav className={styles.controls+(controls?' '+styles.controlsVisible:'')} aria-label="TV bediening"><button onClick={()=>{setPaused(v=>!v);setEpoch(Date.now());}}>{paused?<Play size={18}/>:<Pause size={18}/>} {paused?'Hervatten':'Pauze'}</button><button onClick={advance}><SkipForward size={18}/> Volgende</button><button onClick={()=>{if(document.fullscreenElement)void document.exitFullscreen().catch(()=>{});else void document.documentElement.requestFullscreen().catch(()=>{});}}><Maximize size={18}/> Schermvullend</button></nav>
 </main>;
}
