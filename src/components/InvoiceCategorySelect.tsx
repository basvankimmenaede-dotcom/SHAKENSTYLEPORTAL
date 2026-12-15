'use client';
import {categoryLabel,type InvoiceCategory} from '@/lib/invoice-suppliers';
export default function InvoiceCategorySelect({categories,value,onChange,disabled=false}:{categories:InvoiceCategory[];value:string;onChange:(code:string)=>void;disabled?:boolean}){
 return <select className="select" value={value} onChange={e=>onChange(e.target.value)} disabled={disabled}>
  {!categories.some(c=>c.code===value)&&<option value={value}>Nog te categoriseren</option>}
  {categories.filter(c=>!c.parent_code&&(c.active||c.code===value||categories.some(x=>x.parent_code===c.code&&x.code===value))).map(c=><optgroup key={c.code} label={c.label}>
   {(c.active||c.code===value)&&<option value={c.code}>{c.label}{!c.active?' (inactief)':''}</option>}
   {categories.filter(x=>x.parent_code===c.code&&(x.active||x.code===value)).map(x=><option key={x.code} value={x.code}>{categoryLabel(categories,x.code)}{!x.active?' (inactief)':''}</option>)}
  </optgroup>)}
 </select>;
}
