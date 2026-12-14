/** The same payer can invoice in parts; matching data is evidence, never automatic rejection. */
export type InvoiceHistoryInput={id?:string;crew_member_id?:string|null;supplier_id?:string|null;invoice_number?:string|null;total_amount?:number|string|null;project_numbers?:string[]|null};
export type InvoiceHistoryRow=InvoiceHistoryInput&{id:string;invoice_date?:string|null;status:string;project_lines?:unknown;forwarded_at?:string|null;forward_attempted_at?:string|null;approved_second_by?:string|null};
export type InvoiceHistoryMatch={id:string;invoiceNumber:string;invoiceDate:string|null;amount:number|null;status:string;projects:string[];overlap:string[];sameNumber:boolean;sameAmount:boolean;workHours:number|null;canReplace:boolean};
const numberKey=(v:unknown)=>String(v??'').trim().toLowerCase();
const money=(v:unknown)=>v===null||v===undefined||v===''||!Number.isFinite(Number(v))?null:Math.round(Number(v)*100);
const projects=(v:unknown)=>Array.isArray(v)?[...new Set(v.map(String).filter(n=>/^\d{4,8}$/.test(n)))]:[];
export function matchInvoiceHistory(input:InvoiceHistoryInput,rows:InvoiceHistoryRow[]):InvoiceHistoryMatch[]{
 const party=input.crew_member_id||input.supplier_id;if(!party)return [];
 const number=numberKey(input.invoice_number),amount=money(input.total_amount),numbers=new Set(projects(input.project_numbers));
 return rows.flatMap(row=>{
  if(row.id===input.id||(input.crew_member_id?row.crew_member_id!==party:row.supplier_id!==party))return [];
  const lines=Array.isArray(row.project_lines)?row.project_lines:[],ps=[...new Set([...projects(row.project_numbers),...projects(lines.map(l=>l?.project_number))])];
  const overlap=ps.filter(n=>numbers.has(n)),sameNumber=Boolean(number)&&number===numberKey(row.invoice_number),sameAmount=amount!==null&&money(row.total_amount)===amount;
  if(!sameNumber&&!sameAmount&&!overlap.length)return [];
  const relevant=lines.filter(l=>overlap.includes(String(l?.project_number)));
  const workHours=relevant.length&&relevant.every(l=>l.work_hours!==null&&l.work_hours!==undefined&&l.work_hours!==''&&Number.isFinite(Number(l.work_hours)))?Math.round(relevant.reduce((s,l)=>s+Number(l.work_hours),0)*100)/100:null;
  return [{id:row.id,invoiceNumber:String(row.invoice_number||''),invoiceDate:row.invoice_date||null,amount:money(row.total_amount)===null?null:money(row.total_amount)!/100,status:row.status,projects:ps,overlap,sameNumber,sameAmount,workHours,canReplace:row.status==='rejected'&&!row.forwarded_at&&!row.forward_attempted_at&&!row.approved_second_by}];
 }).sort((a,b)=>Number(b.sameNumber)-Number(a.sameNumber)||b.overlap.length-a.overlap.length||Number(b.sameAmount)-Number(a.sameAmount)||(b.invoiceDate||'').localeCompare(a.invoiceDate||''));
}
export function historyInvoiceUrl(m:{id:string;status:string}){
 return '/planning/crew-invoices?view='+(['approved','rejected'].includes(m.status)?'archive':'approve')+'&invoice='+encodeURIComponent(m.id)+'#invoice-'+encodeURIComponent(m.id);
}
export function historyWarning(m:InvoiceHistoryMatch){
 return [m.sameNumber?(m.status==='rejected'?'Factuurnummer eerder afgekeurd (mogelijke correctie)':'Factuurnummer eerder gebruikt'):null,m.overlap.length?'Project '+m.overlap.map(n=>'#'+n).join(', ')+' eerder gefactureerd':null,m.sameAmount?'Zelfde totaalbedrag':null].filter(Boolean).join(' · ');
}
