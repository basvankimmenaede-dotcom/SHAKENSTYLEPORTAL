
'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle, Folder, Truck, Pause, Play, SkipForward, Maximize } from 'lucide-react';
import BrandLogo from './BrandLogo';
import { addCalendarDays, amsterdamDateKey } from '@/lib/planning-tv';
import { WAREHOUSE_PAGE_MS, warehouseAttention, warehousePages, type WarehouseSnapshot, type WarehouseProject, type WarehouseItem } from '@/lib/planning-tv-warehouse';
import styles from './PlanningTvWarehouseDashboard.module.css';

const dateFormat=new Intl.DateTimeFormat('nl-NL',{timeZone:'Europe/Amsterdam',weekday:'short',day:'numeric',month:'short'});
const clock=new Intl.DateTimeFormat('nl-NL',{timeZone:'Europe/Amsterdam',hour:'2-digit',minute:'2-digit'});
const dateLabel=(date:string)=>dateFormat.format(new Date(date.length===10?date+'T12:00:00Z':date));
const itemKey=(item:WarehouseItem)=>JSON.stringify([item.name,item.quantity]);
const quantityFormat=new Intl.NumberFormat('nl-NL',{maximumFractionDigits:2});
function ItemTitle({item}:{item:WarehouseItem}){
 return <><strong>{quantityFormat.format(item.quantity)}×</strong><span>{item.name}</span></>;
}
function FolderTitle({path}:{path:string[]}){
 return <><Folder size="1.15em"/><div className={styles.folderLabel}>{path.length>1&&<small>{path.slice(0,-1).join(' / ')}{' / '}</small>}<strong>{path[path.length-1]}</strong></div></>;
}
export default function PlanningTvWarehouseDashboard({initialSnapshot,onSnapshot,onNext}:{initialSnapshot:WarehouseSnapshot|null;onSnapshot:(s:WarehouseSnapshot)=>void;onNext:()=>void}){
 const [snapshot,setSnapshot]=useState(initialSnapshot);
 const [now,setNow]=useState(Date.now);
 const [error,setError]=useState('');
 const [loading,setLoading]=useState(false);
 const snapshotRef=useRef(snapshot);snapshotRef.current=snapshot;
 const [denied,setDenied]=useState(false);
 const [paused,setPaused]=useState(false);
 const [visible,setVisible]=useState(true);
 const [capacity,setCapacity]=useState(24);
 const [compactPaths,setCompactPaths]=useState<Set<string>>(()=>new Set());
 const [compactItems,setCompactItems]=useState<Set<string>>(()=>new Set());
 const [index,setIndex]=useState(0);
 const [epoch,setEpoch]=useState(Date.now);
 const [controls,setControls]=useState(true);
 const body=useRef<HTMLDivElement>(null),probe=useRef<HTMLDivElement>(null),folderMeasure=useRef<HTMLDivElement>(null);
 const controlsTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
 const day=amsterdamDateKey(new Date(now));
 const data=snapshot?.date===day?snapshot:null;
 const folderPaths=useMemo(()=>new Map((data?.projects??[]).flatMap(p=>p.items.map(item=>[JSON.stringify(item.path),item.path] as const))),[data]);
 const measuredItems=useMemo(()=>new Map((data?.projects??[]).flatMap(p=>p.items.map(item=>[itemKey(item),item] as const))),[data]);
 const itemCost=useCallback((item:WarehouseItem)=>compactItems.has(itemKey(item))?1.25:2,[compactItems]);
 const folderCost=useCallback((path:string[])=>compactPaths.has(JSON.stringify(path))?1.25:2,[compactPaths]);
 const pages=useMemo(()=>warehousePages(data?.projects??[],capacity,{item:itemCost,folder:folderCost}),[data,capacity,itemCost,folderCost]);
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
  let disposed=false,running=false,blocked=false;
  const controller=new AbortController();
  async function get(path:string){
   const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(35000)]);
   const response=await fetch(path,{cache:'no-store',signal});
   if(response.status===401||response.status===403){blocked=true;if(!disposed){setDenied(true);setError('Geen toegang meer. Log opnieuw in.');}throw new Error('access');}
   if(!response.ok)throw new Error('refresh');
   return response.json();
  }
  function publish(value:WarehouseSnapshot){if(disposed)return;snapshotRef.current=value;setSnapshot(value);onSnapshot(value);}
  async function refresh(){
   if(disposed||running||blocked)return;
   running=true;setLoading(true);
   try{
    const incoming:WarehouseSnapshot=await get('/api/planning/tv/warehouse');
    if(!Array.isArray(incoming.projects)||incoming.date!==day||!Number.isFinite(Date.parse(incoming.fetchedAt)))throw new Error('snapshot');
    const previous=snapshotRef.current?.date===day?snapshotRef.current:null;
    const known=new Map(previous?.projects.map(p=>[p.id,p]));
    let working={...incoming,projects:incoming.projects.map(p=>{const old=known.get(p.id);return old&&!old.issue?{...old,name:p.name,start:p.start,number:p.number}:p;})};
    publish(working);setError('');
    let failed=false;
    // Open the index immediately, then fetch at most three project details at once.
    for(let i=0;i<incoming.projects.length&&!disposed&&!blocked;i+=3){
     await Promise.all(incoming.projects.slice(i,i+3).map(async p=>{
      let detail:WarehouseProject;
      try{
       detail=await get('/api/planning/tv/warehouse?project='+p.id);
       if(detail.id!==p.id||!Array.isArray(detail.items))throw new Error('detail');
       if(detail.issue||detail.vehicleIssue)failed=true;
      }catch{failed=true;detail={...p,issue:'Materialen tijdelijk niet beschikbaar'};}
      if(disposed)return;
      const old=known.get(p.id);
      if(detail.issue&&old&&!old.issue)detail={...detail,items:old.items,hasMaterials:old.hasMaterials,issue:'Materiaalstatus niet actueel'};
      working={...working,projects:working.projects.map(x=>x.id===p.id?detail:x)};
      publish(working);
     }));
    }
    if(!disposed){if(!failed&&!blocked)publish({...working,fetchedAt:new Date().toISOString()});else setError('Niet alle projectgegevens zijn actueel; zie de melding per project.');}
   }catch{if(!disposed&&!blocked)setError('Rentman tijdelijk niet beschikbaar. We proberen het opnieuw.');}
   finally{running=false;if(!disposed)setLoading(false);}
  }
  void refresh();const t=setInterval(()=>{if(!document.hidden)void refresh();},30000);
  const onVisible=()=>{if(!document.hidden)void refresh();};document.addEventListener('visibilitychange',onVisible);
  return()=>{disposed=true;controller.abort();clearInterval(t);document.removeEventListener('visibilitychange',onVisible);};
 },[day,onSnapshot]);
 useEffect(()=>{
  let disposed=false;
  const measure=()=>{
   if(disposed||!body.current||!probe.current)return;
   const h=probe.current.getBoundingClientRect().height;
   if(h<=0)return;
   setCapacity(Math.max(4,Math.floor((body.current.clientHeight-1)/h)));
   const next=new Set<string>();
   const nextItems=new Set<string>();
   folderMeasure.current?.querySelectorAll<HTMLDivElement>('[data-folder-key]').forEach(row=>{
    if(row.getBoundingClientRect().height<=Math.floor(h*1.25)-1&&row.dataset.folderKey)next.add(row.dataset.folderKey);
   });
   folderMeasure.current?.querySelectorAll<HTMLDivElement>('[data-item-key]').forEach(row=>{
    if(row.getBoundingClientRect().height<=Math.floor(h*1.25)-1&&row.dataset.itemKey)nextItems.add(row.dataset.itemKey);
   });
   setCompactPaths(previous=>previous.size===next.size&&[...next].every(key=>previous.has(key))?previous:next);
   setCompactItems(previous=>previous.size===nextItems.size&&[...nextItems].every(key=>previous.has(key))?previous:nextItems);
  };
  const observer=new ResizeObserver(measure);if(body.current)observer.observe(body.current);if(probe.current)observer.observe(probe.current);measure();
  void document.fonts.ready.then(measure);
  return()=>{disposed=true;observer.disconnect();};
 },[page?.columns[0]?.project.id,folderPaths,measuredItems]);
 const stale=!!data&&now-Date.parse(data.fetchedAt)>120000;
 const progress=Math.min(1,Math.max(0,(now-epoch)/WAREHOUSE_PAGE_MS));
 return <main className={styles.screen} onMouseMove={reveal} onPointerDown={reveal} onKeyDown={reveal}>
  <header className={styles.header}><div><div className={styles.brand}><BrandLogo/><span>MAGAZIJN</span></div><h1>Nog te pakken</h1></div><div className={styles.period}>{dateLabel(day)} – {dateLabel(addCalendarDays(day,6))}<small>{data?data.projects.length+' projecten':'Rentman laden'}</small></div><strong className={styles.clock} suppressHydrationWarning>{clock.format(new Date(now))}</strong></header>
  <section className={styles.grid}>
   {Array.from({length:4},(_,i)=>{
    const col=page?.columns[i];if(!col)return <div key={'blank'+i} className={styles.emptyColumn}>{i===0&&!page?(data?'Geen projecten in deze 7 dagen':error?'Magazijngegevens niet beschikbaar':'Magazijngegevens worden geladen…'):null}</div>;
    const p=col.project;const attention=warehouseAttention(p,day);const ready=attention==='ready';
    const starts=amsterdamDateKey(new Date(p.start));
    const near=starts===day||starts===addCalendarDays(day,1);
    const vehicleWarning=attention!=='loading'&&(p.vehicleIssue||(!p.vehicles.length&&near&&p.items.length>0));
    return <article className={styles.column} key={p.id} data-ready={ready} data-attention={attention}>
     <div className={styles.projectHeader}>
      <div className={styles.date}>{starts===day?'Vandaag · ':starts===addCalendarDays(day,1)?'Morgen · ':''}{dateLabel(p.start)}{p.number?' · #'+p.number:''}</div>
      <h2 title={p.name}>{p.name.replace(/^\s*\d{1,2}[.\/-]\d{1,2}\s*\|\s*/, '')}</h2>
      <div className={styles.vehicle} data-warning={vehicleWarning}><Truck size="1em"/><span>{p.vehicleIssue?'Voertuigstatus onbekend':p.vehicles.length?p.vehicles.join(' · '):'Geen voertuig gepland'}</span>{p.departure&&<small>{clock.format(new Date(p.departure))}</small>}</div>
      <div className={styles.count}>{p.issue?p.issue:ready?'Alles gepakt':p.hasMaterials?p.items.length+' items te pakken':'Geen pakmateriaal'}{col.parts>1&&col.part<col.parts?' · Deel '+(col.part+1)+'/'+col.parts:''}</div>
     </div>
     <div className={styles.list} ref={i===0?body:undefined}>
      {i===0&&<><div ref={probe} className={styles.probe}/><div ref={folderMeasure} className={styles.folderMeasure} aria-hidden="true">{Array.from(folderPaths,([key,path])=><div key={key} data-folder-key={key} className={styles.folderRow}><FolderTitle path={path}/></div>)}{Array.from(measuredItems,([key,item])=><div key={key} data-item-key={key} className={styles.itemRow}><ItemTitle item={item}/></div>)}</div></>}
      {ready?<div className={styles.ready}><CheckCircle size="2.4em"/>Alles gepakt</div>:p.issue&&!p.items.length?<div className={styles.readyMuted}>{p.issue}</div>:!p.hasMaterials?<div className={styles.readyMuted}>Geen pakmateriaal</div>:col.rows.map((r,j)=>r.kind==='folder'?<div className={styles.folderRow} data-compact={folderCost(r.path)===1.25} key={j} title={r.name}><FolderTitle path={r.path}/></div>:<div className={styles.itemRow} data-compact={itemCost(r.item)===1.25} title={r.item.name} key={j}><ItemTitle item={r.item}/></div>)}
     </div>
    </article>;
   })}
  </section>
  <footer className={styles.footer}><span className={error||stale?styles.warning:''}>{error|| (stale?'Rentman · gegevens ouder dan 2 minuten':loading?'Rentman · projecten laden…':data?'Rentman · bijgewerkt '+clock.format(new Date(data.fetchedAt)):'Rentman laden')}{denied&&<a href="/login"> Inloggen</a>}</span><span>Pagina {current+1} / {Math.max(1,pages.length)}</span><div className={styles.progress}><i style={{width:paused?'0%':progress*100+'%'}}/></div></footer>
  <nav className={styles.controls+(controls?' '+styles.controlsVisible:'')} aria-label="TV bediening"><button onClick={()=>{setPaused(v=>!v);setEpoch(Date.now());}}>{paused?<Play size={18}/>:<Pause size={18}/>} {paused?'Hervatten':'Pauze'}</button><button onClick={advance}><SkipForward size={18}/> Volgende</button><button onClick={()=>{if(document.fullscreenElement)void document.exitFullscreen().catch(()=>{});else void document.documentElement.requestFullscreen().catch(()=>{});}}><Maximize size={18}/> Schermvullend</button></nav>
 </main>;
}
