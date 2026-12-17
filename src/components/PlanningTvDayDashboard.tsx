'use client';
import { useEffect, useMemo, useRef, useState, useCallback, type CSSProperties } from 'react';
import { Maximize, Minimize, Pause, Play, SkipForward, Truck, Users } from 'lucide-react';
import BrandLogo from './BrandLogo';
import { addCalendarDays, amsterdamDateKey } from '@/lib/planning-tv';
import { DAY_PHASE_MS, dayTimeline, bookingLanes, snapshotCoversDay, type TvDayRow, type TvDaySnapshot } from '@/lib/planning-tv-day';
import styles from './PlanningTvDayDashboard.module.css';

const timeFormat=new Intl.DateTimeFormat('nl-NL',{timeZone:'Europe/Amsterdam',hour:'2-digit',minute:'2-digit'});
const dateFormat=new Intl.DateTimeFormat('nl-NL',{timeZone:'Europe/Amsterdam',weekday:'long',day:'numeric',month:'long'});
const clock=(time:number)=>timeFormat.format(new Date(time));
const PAGE_MS=20_000;
const HOUR=3600_000;

function TimelineRow({row,start,end,now,vehicle=false}:{row:TvDayRow;start:number;end:number;now:number;vehicle?:boolean}){
  const {items,count}=bookingLanes(row.bookings);
  const position=(t:number)=>100*(t-start)/(end-start);
  const active=row.bookings.some(b=>b.start<=now&&now<b.end);
  const past=row.bookings.length>0&&row.bookings.every(b=>b.end<=now);
  return <div className={styles.row} data-testid={vehicle?'vehicle-row':'person-row'}>
    <div className={styles.rowName}>
      <strong title={row.name}>{row.name}</strong>
      <small title={vehicle?row.role:row.role}>{vehicle?(active?'Ingepland nu':row.bookings.length?'Ingepland':'Geen boeking'):row.role}</small>
      {vehicle&&row.role&&<span className={styles.plate}>{row.role}</span>}
    </div>
    <div className={styles.track}>
      {!items.length&&<span className={styles.noBooking}>Geen boeking</span>}
      {items.flatMap(({booking,lane})=>booking.segments.map((seg,i)=>{
        const travel=seg.kind==='travel';
        const completed=seg.end<=now;
        const running=seg.start<=now&&now<seg.end;
        const w=position(seg.end)-position(seg.start);
        const label=travel?'Reis':booking.label;
        const text=w>9?label:w>4?label.slice(0,18):'';
        return <div key={booking.id+':'+i} className={[styles.block,travel?styles.travel:vehicle?styles.vehicle:styles.work,completed?styles.past:'',running?styles.running:''].join(' ')}
          style={{left:position(seg.start)+'%',width:w+'%',top:(100*lane/count)+'%',height:(100/count)+'%'}}
          title={booking.label+' · '+label+' · '+clock(seg.start)+'–'+clock(seg.end)} aria-label={booking.label+' '+label+' '+clock(seg.start)+'–'+clock(seg.end)}>
          <div className={styles.blockContent}>{text&&<strong>{text}</strong>}{w>9&&count===1&&<small>{clock(seg.start)}–{clock(seg.end)}</small>}</div>
        </div>;
      }))}
      {now>=start&&now<=end&&<div className={styles.nowLine} style={{left:position(now)+'%'}}/>}
    </div>
    <span className={styles.srOnly}>{active?'Ingepland nu':past?'Geplande tijd verstreken':''}</span>
  </div>;
}
function TimelineAxis({start,end,now}:{start:number;end:number;now:number}){
  const hours=Array.from({length:Math.floor((end-start)/HOUR)+1},(_,i)=>start+i*HOUR);
  const stride=hours.length>28?3:hours.length>20?2:1;
  return <div className={styles.axis}><div className={styles.axisName}>Naam / functie</div><div className={styles.axisTrack}>
    {hours.filter((_,i)=>i%stride===0).map(h=><span key={h} style={{left:100*(h-start)/(end-start)+'%'}}>{clock(h).slice(0,2)}</span>)}
    {now>=start&&now<=end&&<b className={styles.nowLabel} style={{left:100*(now-start)/(end-start)+'%'}}>{clock(now)}</b>}
  </div></div>;
}

export default function PlanningTvDayDashboard({phase,onNext}:{phase:'today'|'tomorrow';onNext:()=>void}){
  const [snapshot,setSnapshot]=useState<TvDaySnapshot|null>(null);
  const [error,setError]=useState<string|null>(null);
  const [accessError,setAccessError]=useState(false);
  const [now,setNow]=useState(()=>Date.now());
  const [paused,setPaused]=useState(false);
  const [visible,setVisible]=useState(true);
  const [elapsed,setElapsed]=useState(0);
  const [fullScreen,setFullScreen]=useState(false);
  const [controls,setControls]=useState(true);
  const [screenMessage,setScreenMessage]=useState<string|null>(null);
  const [perPage,setPerPage]=useState(14);
  const crewBody=useRef<HTMLDivElement>(null);
  const controlsTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
  const advanced=useRef(false);
  const today=amsterdamDateKey(new Date(now));
  const date=phase==='today'?today:addCalendarDays(today,1);
  const data=snapshotCoversDay(snapshot,date)?snapshot:null;
  const timeline=useMemo(()=>dayTimeline(data,date),[data,date]);
  const duration=DAY_PHASE_MS[phase];
  const pageCount=Math.max(1,Math.ceil(timeline.people.length/perPage));
  const pageIndex=Math.floor(elapsed/PAGE_MS)%pageCount;
  const page=timeline.people.slice(pageIndex*perPage,(pageIndex+1)*perPage);
  const next=useCallback(()=>{if(!advanced.current){advanced.current=true;onNext();}},[onNext]);
  const reveal=useCallback(()=>{setControls(true);if(controlsTimer.current)clearTimeout(controlsTimer.current);controlsTimer.current=setTimeout(()=>setControls(false),5000);},[]);
  useEffect(()=>{reveal();return()=>{if(controlsTimer.current)clearTimeout(controlsTimer.current);};},[reveal]);
  useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(timer);},[]);
  useEffect(()=>{const update=()=>{setVisible(!document.hidden);setNow(Date.now());};update();document.addEventListener('visibilitychange',update);return()=>document.removeEventListener('visibilitychange',update);},[]);
  useEffect(()=>{
    if(paused||!visible||accessError)return;
    let last=Date.now();
    const timer=setInterval(()=>{const t=Date.now();const delta=Math.max(0,t-last);last=t;setElapsed(e=>Math.min(duration,e+delta));},250);
    return()=>clearInterval(timer);
  },[paused,visible,accessError,duration]);
  useEffect(()=>{if(elapsed>=duration)next();},[elapsed,duration,next]);
  useEffect(()=>{setElapsed(0);},[today]);
  useEffect(()=>{
    const el=crewBody.current;if(!el)return;
    const measure=()=>{const h=el.clientHeight;const rh=el.querySelector<HTMLElement>('[data-testid="person-row"]')?.offsetHeight||Math.max(30,Math.min(70,window.innerHeight*.035));setPerPage(Math.max(1,Math.floor(h/Math.max(1,rh))));};
    const observer=new ResizeObserver(measure);observer.observe(el);measure();return()=>observer.disconnect();
  },[timeline.people.length]);
  useEffect(()=>{const f=()=>setFullScreen(Boolean(document.fullscreenElement));f();document.addEventListener('fullscreenchange',f);return()=>document.removeEventListener('fullscreenchange',f);},[]);
  async function toggleFullScreen(){try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen();setScreenMessage(null);}catch{setScreenMessage('Gebruik de schermvullende stand van de browser (F11).');}}
  useEffect(()=>{
    let disposed=false,running=false,denied=false;
    let controller:AbortController|null=null;
    async function refresh(){
      if(disposed||running||denied)return;
      running=true;controller=new AbortController();
      const timeout=setTimeout(()=>controller?.abort(),45_000);
      try{
        const response=await fetch('/api/planning/tv/day',{cache:'no-store',credentials:'same-origin',signal:controller.signal});
        if(response.status===401||response.status===403||response.redirected){denied=true;if(!disposed){setAccessError(true);setError('Opnieuw inloggen om de planning te bekijken.');setSnapshot(null);}return;}
        if(!response.ok)throw Error('fetch');
        const incoming:TvDaySnapshot=await response.json();
        if(!Array.isArray(incoming.people)||!Array.isArray(incoming.vehicles)||!Array.isArray(incoming.warnings)||!Number.isFinite(Date.parse(incoming.fetchedAt))||typeof incoming.date!=='string')throw Error('snapshot');
        if(!disposed){setSnapshot(previous=>previous&&Date.parse(previous.fetchedAt)>Date.parse(incoming.fetchedAt)?previous:incoming);setError(null);}
      }catch{if(!disposed)setError('Rentman tijdelijk niet bereikbaar. Laatst opgehaalde planning blijft zichtbaar.');}
      finally{clearTimeout(timeout);running=false;}
    }
    void refresh();
    const timer=setInterval(()=>{if(!document.hidden)void refresh();},30_000);
    const refreshVisible=()=>{if(!document.hidden)void refresh();};
    document.addEventListener('visibilitychange',refreshVisible);
    return()=>{disposed=true;controller?.abort();clearInterval(timer);document.removeEventListener('visibilitychange',refreshVisible);};
  },[today]);
  const stale=!!data&&now-Date.parse(data.fetchedAt)>120_000;
  const displayNow=phase==='today'?now:-Infinity;
  const livePeople=timeline.people.filter(row=>row.bookings.some(b=>b.start<=displayNow&&displayNow<b.end)).length;
  const nextBooking=timeline.people.flatMap(row=>row.bookings.map(b=>({row,b}))).filter(x=>x.b.start>displayNow).sort((a,b)=>a.b.start-b.b.start)[0];
  const remaining=Math.ceil(Math.max(0,duration-elapsed)/1000);
  const label=phase==='today'?'Vandaag':'Morgen';
  const axisStyle={'--hour-width':(100*HOUR/(timeline.end-timeline.start))+'%','--vehicles':Math.max(1,timeline.vehicles.length)} as CSSProperties;
  return <main className={styles.screen} style={axisStyle} onMouseMove={reveal} onPointerDown={reveal} onKeyDown={reveal} data-phase={phase}>
    <header className={styles.header}>
      <div className={styles.heading}><div className={styles.brand}><BrandLogo/> <small>· {label.toUpperCase()}</small></div><h1>{dateFormat.format(new Date(date+'T12:00:00Z'))}</h1></div>
      <div className={styles.metrics}>
        <div><strong>{data?timeline.people.length:'—'}</strong><span>Medewerkers</span></div>
        <div><strong>{data?timeline.projectCount:'—'}</strong><span>Projecten</span></div>
        <div><strong>{data?timeline.bookedVehicles:'—'}</strong><span>Voertuigen gepland</span></div>
      </div>
      <div className={styles.clock}><strong suppressHydrationWarning>{clock(now)}</strong><small>Amsterdam</small></div>
    </header>
    <section className={styles.crewPanel}>
      <div className={styles.panelHeading}><h2><Users size="1em"/> Personeel</h2><div className={styles.legend}><span><i className={styles.work}/> Werk</span><span><i className={styles.travel}/> Reistijd</span><span><i className={styles.doneSwatch}/> Tijd verstreken</span>{pageCount>1&&<strong>Deel {pageIndex+1}/{pageCount}</strong>}</div></div>
      <TimelineAxis start={timeline.start} end={timeline.end} now={displayNow}/>
      <div className={styles.crewBody} ref={crewBody}>
        {page.map(row=><TimelineRow key={row.id} row={row} start={timeline.start} end={timeline.end} now={displayNow}/>)}
        {!page.length&&<div className={styles.empty}>{data?'Geen medewerkers ingepland voor deze dag.':error?'Dagplanning niet beschikbaar.':'Dagplanning wordt geladen…'}</div>}
      </div>
    </section>
    <section className={styles.vehiclePanel}>
      <div className={styles.panelHeading}><h2><Truck size="1em"/> Bakwagens &amp; voertuigen</h2><span className={styles.muted}>Rentman · boekingen, geen GPS</span></div>
      {timeline.vehicles.map(row=><TimelineRow key={row.id} row={row} start={timeline.start} end={timeline.end} now={displayNow} vehicle/>)}
      {!timeline.vehicles.length&&<div className={styles.empty}>{data?'Geen voertuigen in de planner.':'Voertuigen worden geladen…'}</div>}
    </section>
    <footer className={styles.footer}>
      <div className={styles.status}><i style={{background:error||stale?'#f37021':'#79c698'}}/><span>{error||stale?'Niet actueel':data?'Rentman · bijgewerkt '+clock(Date.parse(data.fetchedAt)):'Rentman laden'}{data?.warnings.length?' · controleer ontbrekende tijden':''}</span></div>
      <div className={styles.live}>{phase==='today'?livePeople+' ingepland op dit moment':'Planning morgen'}{nextBooking&&<span> · Volgende dienst: {nextBooking.row.name} {clock(nextBooking.b.start)}</span>}</div>
      <div className={styles.rotation}><span>{paused?'Gepauzeerd':label+' · '+Math.floor(remaining/60)+':'+String(remaining%60).padStart(2,'0')}</span><div className={styles.progress}><i style={{width:100*elapsed/duration+'%'}}/></div></div>
    </footer>
    {(error||stale)&&<div className={styles.notice} role="status">{error||'De getoonde gegevens zijn ouder dan twee minuten.'}{accessError&&<a href="/login"> Opnieuw inloggen</a>}</div>}
    <nav className={styles.controls+(controls?' '+styles.controlsVisible:'')} aria-label="TV bediening">
      <a href="/planning">Terug naar planning</a>
      <button onClick={()=>setPaused(p=>!p)}>{paused?<Play size={18}/>:<Pause size={18}/>} {paused?'Hervatten':'Pauze'}</button>
      <button onClick={next}><SkipForward size={18}/> Volgende</button>
      <button onClick={()=>void toggleFullScreen()}>{fullScreen?<Minimize size={18}/>:<Maximize size={18}/>} {fullScreen?'Verkleinen':'Schermvullend'}</button>
    </nav>
    {screenMessage&&<div className={styles.notice}>{screenMessage}</div>}
  </main>;
}
