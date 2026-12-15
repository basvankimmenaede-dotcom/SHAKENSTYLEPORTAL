'use client';
import {useState} from 'react';
import {useRouter} from 'next/navigation';
import Link from 'next/link';
import {FileText,ChevronDown,ArchiveRestore,Download} from 'lucide-react';
import {archiveGroup,archiveKindLabel,archiveStatusLabel,archiveQueryString,type ArchiveRow,type ArchiveFilters} from '@/lib/invoice-archive-v2';
import {categoryLabel,type InvoiceCategory,type InvoiceSupplier} from '@/lib/invoice-suppliers';
import {useInvoiceBook,InvoiceBookStart,InvoiceBookFrame} from './InvoiceBook';
import InvoiceShiftComparison from './InvoiceShiftComparison';
import type {InvoiceCheck} from '@/lib/invoice-shift-comparison';
import type {InvoiceLineAudit} from '@/lib/invoice-line-audit';
type Event={invoice_id:string;actor:string;action:string;description:string;created_at:string};
const money=(v:number|null)=>v===null?'—':v.toLocaleString('nl-NL',{style:'currency',currency:'EUR'});
const date=(v:string|null)=>v?new Date(v.length===10?v+'T12:00:00Z':v).toLocaleDateString('nl-NL',{timeZone:'Europe/Amsterdam'}):'—';
const pdf=(r:ArchiveRow)=>r.extractionId?'/api/crew/admin/invoice-extraction/'+r.extractionId+'/pdf':null;
export default function InvoiceArchiveV2({rows,filters,categories,suppliers,crew,approvers,counts,events,audits,comparisons,canManage,highlighted,page,total}:{rows:ArchiveRow[];filters:ArchiveFilters;categories:InvoiceCategory[];suppliers:InvoiceSupplier[];crew:{id:string;full_name:string}[];approvers:{id:string;full_name:string}[];counts:{all:number;approved:number;rejected:number;other:number};events:Event[];audits:Record<string,InvoiceLineAudit>;comparisons:Record<string,InvoiceCheck>;canManage:boolean;highlighted:string;page:number;total:number}){
 const router=useRouter(),book=useInvoiceBook();const [expanded,setExpanded]=useState<string|null>(highlighted||null),[busy,setBusy]=useState<string|null>(null),[error,setError]=useState('');
 const q=archiveQueryString(filters),href=(n:number)=>'/planning/crew-invoices?view=archive&page='+n+(q?'&'+q:'');
 const options=(values:[string,string][])=>values.map(([value,label])=><option key={value} value={value}>{label}</option>);
 async function restore(r:ArchiveRow){if(!canManage||busy||!r.messageId)return;setBusy(r.id);setError('');try{const res=await fetch('/api/crew/admin/invoice-extraction/'+r.messageId,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'restore'})});const j=await res.json();if(!res.ok)throw Error(j.error||'Herstellen mislukt.');router.refresh();}catch(e){setError(e instanceof Error?e.message:'Herstellen mislukt.');}finally{setBusy(null);}}
 function details(r:ArchiveRow,readOnly=false){
  const eventRows=events.filter(e=>e.invoice_id===r.invoiceId),audit=r.invoiceId?audits[r.invoiceId]:null,compare=r.invoiceId?comparisons[r.invoiceId]:null;
  const first=approvers.find(a=>a.id===r.firstBy)?.full_name,second=approvers.find(a=>a.id===r.secondBy)?.full_name;
  return <div className="invoiceV2Detail">
   <div className="invoiceV2Facts">{[['Documenttype',archiveKindLabel[r.kind]],['Status',archiveStatusLabel(r.status)],['Factuurdatum',date(r.invoiceDate)],['Verwerkt',date(r.processedAt)],['Categorie',r.categoryLabel],['Project',r.projectNumbers.map((n,i)=>'#'+n+' '+(r.projectNames[i]||'')).join(', ')||(r.projectScope==='general'?'Algemene kosten':'Project nog te bepalen')],['Excl. btw',money(r.net)],['Btw',money(r.vat)],['Incl. btw',money(r.gross)],['Eerste akkoord',first||(r.firstBy?'Account niet beschikbaar':'—')],['Tweede akkoord',second||(r.secondBy?'Account niet beschikbaar':'—')],['Verzonden',date(r.forwardedAt)]].map(([label,value])=><div key={label}><small>{label}</small><strong>{value}</strong></div>)}</div>
   {r.reason&&<p className="invoiceV2Status pending">{r.reason}</p>}
   {r.status==='approved'&&<p className="invoiceArchiveNote">Doorgestuurd naar de boekhouding; ontvangst of betaling is niet afzonderlijk bevestigd.</p>}
   {r.status==='rejected'&&<p className="invoiceArchiveNote">Afgekeurde versie blijft bewaard; niet doorgestuurd.</p>}
   {!readOnly&&pdf(r)&&<a className="button secondary" target="_blank" rel="noopener noreferrer" href={pdf(r)!}>Originele PDF bekijken</a>}
   {r.party==='supplier'&&r.partyId&&<Link className="button secondary" href={'/planning/crew-invoices?view=suppliers&supplier='+r.partyId}>Leveranciersprofiel</Link>}
   {r.relatedInvoiceId&&<Link className="button secondary" href={'/planning/crew-invoices?invoice='+r.relatedInvoiceId}>Bijbehorende factuur</Link>}
   {!readOnly&&canManage&&r.party==='supplier'&&r.invoiceId&&r.status==='approved'&&<Link className="button secondary" href={'/planning/billing?supplierInvoice='+r.invoiceId}>Handmatige doorbelasting (optioneel)</Link>}
   {!readOnly&&canManage&&['unclassified','email'].includes(r.kind)&&r.messageId&&<button type="button" className="button secondary" disabled={busy===r.id} onClick={()=>void restore(r)}><ArchiveRestore size={15}/> E-mail herstellen</button>}
   {audit&&<details className="invoiceV2Disclosure"><summary>Hercontrole originele PDF · {audit.verifiedTotal?'Bedragen kloppen':'Controle onvolledig'}</summary><p>Herkenning achteraf verandert de opgeslagen factuur niet. {audit.warnings.join(' ')}</p><div className="invoiceV2Facts"><div><small>PDF excl. btw</small><strong>{money(audit.net)}</strong></div><div><small>PDF btw</small><strong>{money(audit.vat)}</strong></div><div><small>PDF totaal</small><strong>{money(audit.gross)}</strong></div></div>{audit.lines.map((l,i)=><div className="invoiceV2HistoryRow" key={i}><span>{l.description}</span><span>{l.quantity} × {money(l.unitPrice)}</span><strong>{money(l.net)}</strong></div>)}</details>}
   {compare&&compare.projects.length>0&&<details className="invoiceV2Disclosure"><summary>Shiftrapport- en tariefcontrole</summary><InvoiceShiftComparison comparison={compare}/></details>}
   {eventRows.length>0&&<details open={readOnly} className="invoiceV2Disclosure"><summary>Goedkeuringshistorie ({eventRows.length})</summary>{eventRows.map((e,i)=><div className="invoiceV2Audit" key={i}><small>{new Date(e.created_at).toLocaleString('nl-NL')} · {e.actor}</small><strong>{e.action==='first_approved'?'Eerste akkoord':e.action==='second_approved'?'Tweede akkoord':e.action==='forwarded'?'Doorgestuurd':e.action==='rejected'?'Afgekeurd':e.action==='project_review_updated'?'Project aangepast':e.action}</strong><span>{e.description}</span></div>)}</details>}
  </div>;
 }
 const current=rows.find(r=>r.id===book.current);
 if(book.active)return <InvoiceBookFrame book={book} busy={false} readOnly title={current?current.name+' · '+(current.number||archiveKindLabel[current.kind]):'Archief'} pdfUrl={current?pdf(current):null}>{current&&details(current,true)}</InvoiceBookFrame>;
 return <section className="invoiceV2Section">
  <div className="invoiceV2Heading"><div><h2>Archief</h2><small>{total} documenten in selectie · {counts.all} totaal</small></div><div className="invoiceV2Inline"><a className="button secondary" href={'/api/crew/admin/invoice-archive/export?format=xlsx&'+q}><Download size={15}/> Excel</a><a className="button secondary" href={'/api/crew/admin/invoice-archive/export?format=zip&'+q}><Download size={15}/> PDF ZIP</a></div></div>
  <div className="invoiceV2Counts">{[['all','Alle documenten',counts.all],['approved','Doorgestuurd',counts.approved],['rejected','Afgekeurd',counts.rejected],['other','Overige documenten',counts.other]].map(([value,label,count])=><Link key={value} className={'invoiceV2Count '+(filters.status===value?'selected':'')} href={'/planning/crew-invoices?view=archive&'+archiveQueryString({...filters,status:String(value)})}><span>{label}</span><strong>{count}</strong></Link>)}</div>
  <form method="get" action="/planning/crew-invoices" className="invoiceV2Editor"><input type="hidden" name="view" value="archive"/>
   <div className="invoiceV2Filters">
    <label>Zoeken<input className="input" name="q" defaultValue={filters.q} placeholder="Naam, nummer, project, KvK"/></label>
    <label>Status<select className="select" name="status" defaultValue={filters.status}>{options([['all','Alle statussen'],['approved','Doorgestuurd'],['rejected','Afgekeurd'],['other','Overige documenten']])}</select></label>
    <label>Afzender<select className="select" name="party" defaultValue={filters.party}>{options([['all','Alle afzenders'],['crew','Personeel'],['supplier','Leveranciers'],['unknown','Onbekend']])}</select></label>
    <label>Leverancier / crew<select className="select" name="partyId" defaultValue={filters.partyId}><option value="">Alle afzenders</option><optgroup label="Leveranciers">{suppliers.map(s=><option key={s.id} value={s.id}>{s.company_name}{s.active===false?' (inactief)':''}</option>)}</optgroup><optgroup label="Crew">{crew.map(s=><option key={s.id} value={s.id}>{s.full_name}</option>)}</optgroup></select></label>
    <label>Categorie<select className="select" name="category" defaultValue={filters.category}><option value="">Alle categorieën</option>{categories.map(c=><option key={c.code} value={c.code}>{categoryLabel(categories,c.code)}</option>)}</select></label>
    <label>Project<input className="input" name="project" defaultValue={filters.project} placeholder="Nummer of projectnaam"/></label>
    <label>Datumtype<select className="select" name="dateType" defaultValue={filters.dateType}>{options([['invoice','Factuurdatum'],['processed','Verwerkingsdatum']])}</select></label>
    <label>Vanaf<input className="input" type="date" name="from" defaultValue={filters.from}/></label><label>Tot en met<input className="input" type="date" name="to" defaultValue={filters.to}/></label>
    <label>Documenttype<select className="select" name="kind" defaultValue={filters.kind}><option value="all">Alle documenten</option>{Object.entries(archiveKindLabel).map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>
    <label>Projecttoewijzing<select className="select" name="scope" defaultValue={filters.scope}>{options([['all','Alles'],['project','Gekoppeld'],['general','Algemene kosten'],['pending','Nog te bepalen']])}</select></label>
    <label>Goedkeurder<select className="select" name="approver" defaultValue={filters.approver}><option value="">Alle goedkeurders</option>{approvers.map(a=><option key={a.id} value={a.id}>{a.full_name}</option>)}</select></label>
    <label>Vanaf bedrag incl.<input className="input" type="number" step=".01" min="0" name="min" defaultValue={filters.min}/></label><label>Tot bedrag incl.<input className="input" type="number" step=".01" min="0" name="max" defaultValue={filters.max}/></label>
    <label>Groeperen<select className="select" name="group" defaultValue={filters.group}>{options([['none','Niet groeperen'],['party','Afzender'],['project','Project'],['category','Categorie'],['month','Maand']])}</select></label>
    <label>Sorteren<select className="select" name="sort" defaultValue={filters.sort}>{options([['newest','Nieuwste eerst'],['oldest','Oudste eerst'],['amount_desc','Hoogste bedrag'],['amount_asc','Laagste bedrag']])}</select></label>
   </div><div className="invoiceV2Inline"><button className="button orange" type="submit">Filters toepassen</button><Link className="button secondary" href="/planning/crew-invoices?view=archive">Wissen</Link></div></form>
  <div className="invoiceV2Heading"><span>{rows.length} op deze pagina</span><InvoiceBookStart count={rows.length} label="Factuurboek bekijken" onClick={()=>book.start(rows.map(r=>r.id))}/></div>
  {error&&<p className="invoiceProcessMessage error" role="alert">{error}</p>}
  <div className="invoiceV2ArchiveHead"><span>Afzender / document</span><span>Project · categorie</span><span>Factuurdatum</span><span>Incl. btw</span><span>Status</span><span/></div>
  {rows.map((r,i)=>{const group=archiveGroup(r,filters),show=group&&(i===0||archiveGroup(rows[i-1],filters)!==group);return <div key={r.id}>{show&&<h3 className="invoiceV2Group">{group}</h3>}<article id={'invoice-'+r.id} className={'invoiceV2Entry '+(highlighted===r.id?'invoiceFocused':'')}><button type="button" className="invoiceV2ArchiveRow" onClick={()=>setExpanded(expanded===r.id?null:r.id)} aria-expanded={expanded===r.id}><span className="invoiceV2Identity"><FileText size={17}/><span><strong>{r.name}</strong><small>{r.number||r.filename||archiveKindLabel[r.kind]}</small></span></span><span><strong>{r.projectNumbers.map(n=>'#'+n).join(' · ')||(r.projectScope==='general'?'Algemene kosten':'—')}</strong><small>{r.categoryLabel}</small></span><span>{date(r.invoiceDate)}</span><strong className="invoiceV2Numeric">{money(r.gross)}</strong><span className={'invoiceV2Status '+(r.status==='approved'?'match':r.status==='rejected'?'difference':'pending')}>{archiveStatusLabel(r.status)}</span><ChevronDown size={16}/></button>{expanded===r.id&&details(r)}</article></div>;})}
  {!rows.length&&<p className="invoiceQueueEmpty">Geen documenten in deze selectie.</p>}
  {total>25&&<div className="invoicePageNav"><span>Pagina {page} van {Math.ceil(total/25)}</span>{page>1&&<Link className="button secondary" href={href(page-1)}>Vorige</Link>}{page*25<total&&<Link className="button secondary" href={href(page+1)}>Volgende</Link>}</div>}
  <p className="invoiceArchiveNote">Bedragen zonder bevestigde btw-splitsing blijven onbekend. PDF-export: maximaal 25 documenten en 4 MB per selectie; gebruik de filters bij grotere bestanden.</p>
 </section>;
}
