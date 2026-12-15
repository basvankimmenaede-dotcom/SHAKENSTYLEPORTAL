'use client';
import {useState} from 'react';
import Link from 'next/link';
import {Building2,Plus,ChevronDown,Search} from 'lucide-react';
import {categoryLabel,type InvoiceSupplier,type InvoiceCategory} from '@/lib/invoice-suppliers';
import {archiveStatusLabel,type ArchiveRow} from '@/lib/invoice-archive-v2';
import InvoiceSupplierEditor from './InvoiceSupplierEditor';
export default function InvoiceSupplierDirectory({suppliers,categories,rows,canManage,initialSupplier=''}:{suppliers:InvoiceSupplier[];categories:InvoiceCategory[];rows:ArchiveRow[];canManage:boolean;initialSupplier?:string}){
 const [search,setSearch]=useState(''),[category,setCategory]=useState(''),[state,setState]=useState('all'),[expanded,setExpanded]=useState<string|null>(initialSupplier||null),[editing,setEditing]=useState<string|null>(null),[notice,setNotice]=useState('');
 const filtered=suppliers.filter(s=>[s.company_name,...(s.aliases||[]),s.kvk_number||'',s.vat_number||'',s.invoice_email||'',s.contact_email||''].join(' ').toLowerCase().includes(search.toLowerCase())&&(state==='all'||(state==='active')===(s.active!==false))&&(!category||(s.default_category_code||s.default_cost_category)===category||categories.some(c=>c.code===(s.default_category_code||s.default_cost_category)&&c.parent_code===category)));
 return <section className="invoiceV2Section"><div className="invoiceV2Heading"><div><h2>Leveranciers</h2><small>{filtered.length} van {suppliers.length} leveranciers</small></div>{canManage&&<button type="button" className="button orange" onClick={()=>setEditing('new')}><Plus size={16}/> Leverancier toevoegen</button>}</div>
  {notice&&<p role="status" className="invoiceProcessMessage success">{notice}</p>}
  {editing==='new'&&<InvoiceSupplierEditor categories={categories} onSaved={s=>{setEditing(null);setExpanded(s.id);setNotice(s.company_name+' opgeslagen.');}} onCancel={()=>setEditing(null)}/>}
  <div className="invoiceV2Filters"><label><span>Zoeken</span><input className="input" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Naam, handelsnaam, KvK, btw"/></label><label><span>Categorie</span><select className="select" value={category} onChange={e=>setCategory(e.target.value)}><option value="">Alle categorieën</option>{categories.map(c=><option key={c.code} value={c.code}>{categoryLabel(categories,c.code)}</option>)}</select></label><label><span>Status</span><select className="select" value={state} onChange={e=>setState(e.target.value)}><option value="all">Alle leveranciers</option><option value="active">Actief</option><option value="inactive">Inactief</option></select></label></div>
  <div className="invoiceV2SupplierHead"><span>Leverancier</span><span>Categorie</span><span>Facturen</span><span>Laatste factuur</span><span/></div>
  {filtered.map(s=>{const invoices=rows.filter(r=>r.partyId===s.id&&r.invoiceId).sort((a,b)=>(b.invoiceDate||'').localeCompare(a.invoiceDate||''));const open=expanded===s.id;return <article key={s.id} className="invoiceV2Entry">
   <button type="button" className="invoiceV2SupplierRow" onClick={()=>{setExpanded(open?null:s.id);setEditing(null);}} aria-expanded={open}>
    <span className="invoiceV2Identity"><Building2 size={17}/><span><strong>{s.company_name}</strong><small>{s.kvk_number?'KvK '+s.kvk_number:'KvK onbekend'}{s.active===false?' · Inactief':''}</small></span></span>
    <span>{categoryLabel(categories,s.default_category_code,s.default_cost_category)}</span><strong className="invoiceV2Numeric">{invoices.length}</strong><span>{invoices[0]?.invoiceDate||'—'}</span><ChevronDown size={16}/>
   </button>
   {open&&<div className="invoiceV2Detail">{editing===s.id&&canManage?<InvoiceSupplierEditor supplier={s} categories={categories} onSaved={v=>{setEditing(null);setNotice(v.company_name+' opgeslagen.');}} onCancel={()=>setEditing(null)}/>:<>
    <div className="invoiceV2Heading"><strong>Bedrijfsgegevens</strong>{canManage&&<button type="button" className="button secondary" onClick={()=>setEditing(s.id)}>Gegevens wijzigen</button>}</div>
    <div className="invoiceV2Facts">{[['Handelsnamen',(s.aliases||[]).join(', ')],['Btw',s.vat_number],['Factuurmail',s.invoice_email||s.contact_email],['Adres',[s.address,s.postal_code,s.city,s.country].filter(Boolean).join(', ')],['Exact-relatie',s.exact_reference],['IBAN',s.verified_iban?'Gecontroleerd · eindigt op '+s.verified_iban.slice(-4):'Niet bevestigd'],['Notities',s.notes]].map(([label,value])=><div key={label}><small>{label}</small><strong>{value||'—'}</strong></div>)}</div>
    <div className="invoiceV2Heading"><strong>Factuurhistorie · {invoices.length}</strong><Link href={'/planning/crew-invoices?view=archive&partyId='+s.id} className="button secondary">Naar archief</Link></div>
    <div className="invoiceV2History">{invoices.length?invoices.map(i=><Link className="invoiceV2HistoryRow" key={i.id} href={'/planning/crew-invoices?invoice='+i.invoiceId+'#invoice-'+i.invoiceId}><span><strong>{i.number}</strong><small>{i.invoiceDate||'Datum onbekend'} · {i.projectNumbers.map(n=>'#'+n).join(', ')||'Geen project'}</small></span><span>{archiveStatusLabel(i.status)}</span><span className="invoiceV2Numeric">{i.gross===null?'—':i.gross.toLocaleString('nl-NL',{style:'currency',currency:'EUR'})}</span></Link>):<p>Nog geen facturen.</p>}</div>
   </>}</div>}
  </article>;})}
  {!filtered.length&&<p className="invoiceQueueEmpty"><Search size={16}/> Geen leveranciers in deze selectie.</p>}
 </section>;
}
