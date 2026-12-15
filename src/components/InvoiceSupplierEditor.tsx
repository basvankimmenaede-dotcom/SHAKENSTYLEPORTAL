'use client';
import {useState} from 'react';
import {useRouter} from 'next/navigation';
import type {InvoiceCategory,InvoiceSupplier} from '@/lib/invoice-suppliers';
import type {SupplierEvidence} from '@/lib/invoice-supplier-recognition';
import InvoiceCategorySelect from './InvoiceCategorySelect';
export default function InvoiceSupplierEditor({supplier,evidence,categories,onSaved,onCancel}:{supplier?:InvoiceSupplier;evidence?:SupplierEvidence;categories:InvoiceCategory[];onSaved:(s:InvoiceSupplier)=>void;onCancel:()=>void}){
 const router=useRouter();const [v,setV]=useState({companyName:supplier?.company_name||evidence?.name||'',aliases:(supplier?.aliases||[]).join('\n'),contactEmail:supplier?.contact_email||evidence?.contactEmail||'',invoiceEmail:supplier?.invoice_email||evidence?.invoiceEmail||'',kvkNumber:supplier?.kvk_number||evidence?.kvk||'',vatNumber:supplier?.vat_number||evidence?.vat||'',address:supplier?.address||evidence?.address||'',postalCode:supplier?.postal_code||evidence?.postalCode||'',city:supplier?.city||evidence?.city||'',country:supplier?.country||evidence?.country||'',exactReference:supplier?.exact_reference||'',notes:supplier?.notes||'',verifiedIban:supplier?.verified_iban||'',defaultCategoryCode:supplier?.default_category_code||supplier?.default_cost_category||categories.find(c=>c.code===evidence?.categoryHint&&c.active)?.code||'overig',active:supplier?.active!==false});
 const [bank,setBank]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const field=(key:keyof typeof v,label:string,maxLength=160)=><label key={key}>{label}<input className="input" value={String(v[key])} maxLength={maxLength} onChange={e=>setV(old=>({...old,[key]:e.target.value}))} disabled={busy}/></label>;
 async function save(){
  if(busy)return;setBusy(true);setError('');
  try{const response=await fetch('/api/crew/admin/invoice-suppliers',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({...v,id:supplier?.id,expectedUpdatedAt:supplier?.updated_at,aliases:v.aliases.split(/\n|;/).map(s=>s.trim()).filter(Boolean),confirmBankChange:bank})});const result=await response.json();if(!response.ok||!result.supplier)throw Error(result.error||'Opslaan mislukt.');onSaved(result.supplier);router.refresh();}
  catch(e){setError(e instanceof Error?e.message:'Opslaan mislukt.');}finally{setBusy(false);}
 }
 return <div className="invoiceSupplierAddForm invoiceV2Editor"><div className="invoiceV2Heading"><strong>{supplier?'Leverancier wijzigen':'Nieuwe leverancier'}</strong>{evidence&&<span className="invoiceV2Status pending">{evidence.name||evidence.kvk||evidence.vat||evidence.email||evidence.address?'Voorstel uit document · controleer':'Geen gegevens herkend · handmatig invullen'}</span>}</div>
  {evidence?.nameSource==='domain'&&<p className="invoiceArchiveNote">Naam afgeleid van het e-maildomein. Controleer de officiële bedrijfsnaam op het originele document.</p>}
  {evidence?.identityWarning&&<p className="invoiceV2Status difference" role="alert">{evidence.identityWarning}</p>}
  {evidence?.bankAccountHint&&!evidence.ibanWarning&&<p className="invoiceArchiveNote">IBAN op document eindigt op {evidence.bankAccountHint}. Vul het gecontroleerde IBAN pas in na onafhankelijke bevestiging.</p>}
  {evidence?.ibanWarning&&<p className="invoiceV2Status difference">Meerdere IBANs op de PDF. Controleer onafhankelijk bij de leverancier.</p>}
  {error&&<p role="alert" className="invoiceProcessMessage error">{error}</p>}
  <div className="invoiceV2Fields">{field('companyName','Officiële bedrijfsnaam')}{field('kvkNumber','KvK / registratienummer',40)}{field('vatNumber','Btw-nummer',40)}
   {field('invoiceEmail','Factuurmail',254)}{field('contactEmail','Contactmail',254)}
   <label>Standaardcategorie<InvoiceCategorySelect categories={categories} value={v.defaultCategoryCode} onChange={x=>setV(old=>({...old,defaultCategoryCode:x}))} disabled={busy}/></label>
   {field('address','Straat en huisnummer',250)}{field('postalCode','Postcode',30)}{field('city','Plaats',100)}{field('country','Land',80)}{field('exactReference','Exact-relatienummer',80)}
   <label>Handelsnamen / aliassen<textarea className="input" rows={2} value={v.aliases} onChange={e=>setV(old=>({...old,aliases:e.target.value}))} placeholder="Eén handelsnaam per regel" disabled={busy}/></label>
   <label>Interne notities<textarea className="input" rows={2} maxLength={2000} value={v.notes} onChange={e=>setV(old=>({...old,notes:e.target.value}))} disabled={busy}/></label>
   <label>Gecontroleerd IBAN<input className="input" value={v.verifiedIban} disabled={!bank||busy} onChange={e=>setV(old=>({...old,verifiedIban:e.target.value}))}/></label>
  </div>
  <div className="invoiceV2Inline"><label><input type="checkbox" checked={bank} onChange={e=>setBank(e.target.checked)} disabled={busy}/> Betaalgegevens onafhankelijk gecontroleerd; wijziging toestaan</label>
   <label><input type="checkbox" checked={v.active} onChange={e=>setV(old=>({...old,active:e.target.checked}))} disabled={busy}/> Actief</label></div>
  <div className="invoiceSupplierActions"><button type="button" className="button orange" onClick={()=>void save()} disabled={busy||v.companyName.trim().length<2}>{busy?'Opslaan…':'Leverancier opslaan'}</button><button type="button" className="button secondary" onClick={onCancel} disabled={busy}>Annuleren</button></div>
 </div>;
}
