import Link from 'next/link';
import {Archive,ClipboardCheck,AlertTriangle,Building2,Settings} from 'lucide-react';
export type InvoiceTab='open'|'approve'|'differences'|'archive'|'suppliers'|'settings';
const entries=[
 {key:'open',label:'Nieuw binnengekomen',icon:ClipboardCheck},
 {key:'approve',label:'Goedkeuren',icon:AlertTriangle},
 {key:'archive',label:'Archief',icon:Archive},
 {key:'suppliers',label:'Leveranciers',icon:Building2},
 {key:'settings',label:'Instellingen',icon:Settings}
] as const;
export default function InvoiceOfficeTabs({active,counts}:{active:InvoiceTab;counts:{open:number;approve:number;archive:number;differences:number}}){
 return <nav className="invoiceOfficeTabs" aria-label="Factuuroverzicht">
  {entries.map(entry=>{
   const Icon=entry.icon;
   return <Link href={'/planning/crew-invoices?view='+entry.key} key={entry.key}
    className={'invoiceOfficeTab '+(active===entry.key||active==='differences'&&entry.key==='approve'?'active':'')}>
    <Icon size={17}/><span>{entry.label}</span>
    {entry.key==='open'&&<strong>{counts.open}</strong>}
    {entry.key==='archive'&&<strong>{counts.archive}</strong>}
    {entry.key==='approve'&&<strong>{counts.approve}</strong>}
   </Link>;
  })}
 </nav>;
}
