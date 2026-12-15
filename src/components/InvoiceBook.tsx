'use client';
import {createContext,useContext,useEffect,useRef,useState,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {ArrowLeft,ChevronLeft,ChevronRight,ExternalLink,CheckCircle2,BookOpen} from 'lucide-react';
type Outcome='processed'|'correction';
export function useInvoiceBook(){
 const [keys,setKeys]=useState<string[]|null>(null);
 const [position,setPosition]=useState(0);
 const [outcomes,setOutcomes]=useState<Record<string,Outcome>>({});
 const [skipped,setSkipped]=useState<string[]>([]);
 const [dirty,setDirty]=useState(false);
 const canLeave=()=>!dirty||window.confirm('Je hebt niet-opgeslagen wijzigingen. Wil je toch verder?');
 const current=keys?.[position]||null;
 function start(rows:string[],first?:string){if(!rows.length)return;setKeys([...new Set(rows)]);setPosition(first?Math.max(0,rows.indexOf(first)):0);setOutcomes({});setSkipped([]);setDirty(false);}
 function nextIndex(from:number,direction:number,done:Record<string,Outcome>=outcomes){let i=from+direction;while(keys&&i>=0&&i<keys.length&&done[keys[i]])i+=direction;return i;}
 function move(direction:number){if(!keys||!canLeave())return;const i=nextIndex(position,direction);if(i<0||i>keys.length)return;setDirty(false);setPosition(i);}
 function skip(){if(!keys||!current||!canLeave())return;setSkipped(s=>s.includes(current)?s:[...s,current]);setDirty(false);setPosition(nextIndex(position,1));}
 function finish(ids:string[],outcome:Outcome='processed'){if(!keys)return;const done={...outcomes};for(const id of ids)done[id]=outcome;setOutcomes(done);setSkipped(s=>s.filter(k=>!ids.includes(k)));setDirty(false);if(current&&ids.includes(current))setPosition(nextIndex(position,1,done));}
 function exit(){if(canLeave()){setKeys(null);setDirty(false);}}
 function retry(){if(!keys)return;const remaining=keys.filter(k=>!outcomes[k]);setKeys([...remaining,...keys.filter(k=>outcomes[k])]);setPosition(0);setSkipped([]);setDirty(false);}
 useEffect(()=>{if(!keys||!dirty)return;const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue='';};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn);},[keys,dirty]);
 return {active:keys!==null,keys:keys||[],position,current,outcomes,skipped,dirty,setDirty,start,move,skip,finish,exit,retry,canPrevious:nextIndex(position,-1)>=0,remaining:(keys||[]).filter(k=>!outcomes[k]).length};
}
type Book=ReturnType<typeof useInvoiceBook>;
const Footer=createContext<{primary:HTMLDivElement|null;other:HTMLDivElement|null}>({primary:null,other:null});
export function InvoiceBookActions({children,bookMode=false}:{children:ReactNode;bookMode?:boolean}){
 const target=useContext(Footer).primary;
 return bookMode&&target?createPortal(children,target):<>{children}</>;
}
export function InvoiceBookOtherActions({children,bookMode=false}:{children:ReactNode;bookMode?:boolean}){
 const target=useContext(Footer).other;
 return bookMode&&target?createPortal(children,target):<>{children}</>;
}
export function InvoiceBookStart({count,onClick,label='Start factuurcontrole'}:{count:number;onClick:()=>void;label?:string}){
 return <button type="button" className="button orange invoiceBookStart" disabled={!count} onClick={onClick}><BookOpen size={17}/>{label}{count>0?' ('+count+')':''}</button>;
}
export function InvoiceBookFrame({book,busy,pdfUrl,title,children,readOnly=false}:{book:Book;busy:boolean;pdfUrl:string|null;title:string;children:ReactNode;readOnly?:boolean}){
 const [footer,setFooter]=useState<HTMLDivElement|null>(null);
 const [other,setOther]=useState<HTMLDivElement|null>(null);
 const frame=useRef<HTMLElement|null>(null);
 const done=Object.values(book.outcomes),total=book.keys.length,finished=!book.current;
 const [zoom,setZoom]=useState(false);
 const currentKey=book.current;
 useEffect(()=>{setZoom(false);},[currentKey]);
 useEffect(()=>{
  function key(e:KeyboardEvent){
   const el=e.target as HTMLElement|null;
   if(busy||e.defaultPrevented||e.altKey||e.ctrlKey||e.metaKey||document.querySelector('.invoiceDecisionOverlay,.invoicePdfOverlay'))return;
   if(e.key==='Escape'){e.preventDefault();book.exit();return;}
   if(e.key==='Tab'&&frame.current){const items=[...frame.current.querySelectorAll<HTMLElement>('button:not(:disabled),a[href],input:not(:disabled),select:not(:disabled),textarea:not(:disabled),iframe,summary,[tabindex="0"]')].filter(x=>x.getClientRects().length>0);if(items.length){if(e.shiftKey&&(document.activeElement===items[0]||document.activeElement===frame.current)){e.preventDefault();items[items.length-1].focus();}else if(!e.shiftKey&&document.activeElement===items[items.length-1]){e.preventDefault();items[0].focus();}}return;}
   if(el?.closest('input,textarea,select,button,a,summary,[contenteditable=true]'))return;
   if(e.key==='ArrowRight'){e.preventDefault();book.move(1);}
   if(e.key==='ArrowLeft'){e.preventDefault();book.move(-1);}
  }
  window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key);
 },[book,busy]);
 useEffect(()=>{const old=document.body.style.overflow,previous=document.activeElement as HTMLElement|null;document.body.style.overflow='hidden';frame.current?.focus();return()=>{document.body.style.overflow=old;previous?.focus();};},[]);
 return <section ref={frame} tabIndex={-1} className="invoiceBook" role="dialog" aria-modal="true" aria-label="Factuurboek" onChangeCapture={e=>{if((e.target as HTMLElement).matches('input,select,textarea'))book.setDirty(true);}}>
  <header className="invoiceBookHeader"><button type="button" className="button secondary" onClick={book.exit} disabled={busy}><ArrowLeft size={17}/> Overzicht</button>
   <div className="invoiceBookProgress"><strong>{finished?(readOnly?'Einde selectie':'Controleronde afgerond'):'Factuur '+(book.position+1)+' van '+total}</strong><div className="invoiceBookProgressTrack"><span style={{width:Math.min(100,100*(finished?total:book.position+1)/Math.max(1,total))+'%'}}/></div></div>
   <div className="invoiceBookNavigation"><button type="button" className="button secondary invoiceIconButton" aria-label="Vorige factuur" title="Vorige factuur" disabled={busy||!book.canPrevious} onClick={()=>book.move(-1)}><ChevronLeft size={20}/></button><button type="button" className="button secondary invoiceIconButton" aria-label="Volgende factuur" title="Volgende factuur" disabled={busy||finished} onClick={()=>book.move(1)}><ChevronRight size={20}/></button></div>
  </header>
  {finished&&readOnly?<div className="invoiceBookSummary"><h2>Einde selectie</h2><button type="button" className="button secondary" onClick={book.exit}>Naar overzicht</button></div>:finished?<div className="invoiceBookSummary"><CheckCircle2 size={38}/><h2>Controleronde afgerond</h2><p>De niet-verwerkte facturen en eventuele volgende pagina’s blijven in het overzicht staan.</p><div className="invoiceBookSummaryGrid"><div><strong>{done.filter(x=>x==='processed').length}</strong><span>Verwerkt</span></div><div><strong>{book.remaining}</strong><span>Nog te behandelen</span></div><div><strong>{done.filter(x=>x==='correction').length}</strong><span>Afkeur / correctie</span></div></div><div className="invoiceBookNavigation"><button className="button secondary" onClick={book.exit}>Naar overzicht</button>{book.remaining>0&&<button className="button orange" onClick={book.retry}>Resterende facturen bekijken</button>}</div></div>:
  <><div className={'invoiceBookSpread '+(zoom?'pdfFocus':'')}>
   <div className="invoiceBookPdf"><div className="invoiceBookPanelHeader"><strong>Originele PDF</strong><div className="invoiceBookNavigation">{pdfUrl&&<><button type="button" className="button secondary" onClick={()=>setZoom(z=>!z)}>{zoom?'Naast elkaar':'PDF vergroten'}</button><a className="button secondary invoiceIconButton" href={pdfUrl} target="_blank" rel="noopener noreferrer" aria-label="Open originele PDF in nieuw tabblad"><ExternalLink size={17}/></a></>}</div></div>
    {pdfUrl?<iframe key={pdfUrl} title={'Originele PDF: '+title} src={pdfUrl}/>:<p className="invoiceBookNoPdf">Geen PDF beschikbaar voor deze bijlage.</p>}
   </div>
   <div className="invoiceBookControl" key={book.current}><div className="invoiceBookPanelHeader"><strong>{title}</strong></div><div className="invoiceBookControlBody"><Footer.Provider value={{primary:footer,other}}>{children}</Footer.Provider></div></div>
  </div>
  {readOnly?<footer className="invoiceBookFooter"><span className="invoiceBookFooterHint">Alleen-lezen · geen boekingen gewijzigd</span><button type="button" className="button secondary" onClick={book.exit}>Overzicht</button></footer>:<footer className="invoiceBookFooter"><div className="invoiceBookFooterLeft"><div className="invoiceBookOtherContent invoiceBookInlineActions" ref={setOther} aria-label="Overige acties"/><span className="invoiceBookFooterHint">{book.dirty?'Niet-opgeslagen wijzigingen':done.length+' van '+total+' in deze selectie behandeld'}</span></div><div className="invoiceBookNavigation"><button type="button" className="button secondary" onClick={book.skip} disabled={busy}>Overslaan</button><div className="invoiceBookPrimary" ref={setFooter}/></div></footer>}</>}
 </section>;
}
