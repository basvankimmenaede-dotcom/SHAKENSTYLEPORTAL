import 'server-only';
import {createAdminClient} from '@/lib/supabase/admin';
import {matchInvoiceHistory,type InvoiceHistoryInput,type InvoiceHistoryRow} from './invoice-history';
type Db=ReturnType<typeof createAdminClient>;
export async function loadInvoiceHistoryBatch(db:Db,inputs:(InvoiceHistoryInput&{id:string})[]){
 const rows:InvoiceHistoryRow[]=[];
 for(const column of ['crew_member_id','supplier_id'] as const){
  const ids=[...new Set(inputs.map(x=>x[column]).filter((x):x is string=>Boolean(x)))];
  for(let i=0;i<ids.length;i+=40){
   // Read complete party history, including rejected documents; never rely on the current invoice page.
   for(let start=0;;start+=500){
    const {data,error}=await db.from('crew_invoices').select('id,crew_member_id,supplier_id,invoice_number,invoice_date,total_amount,status,project_numbers,project_lines,forwarded_at,forward_attempted_at,approved_second_by')
     .in(column,ids.slice(i,i+40)).order('id').range(start,start+499);
    if(error)throw new Error('Factuurhistorie kon niet worden gecontroleerd.');
    rows.push(...((data||[]) as InvoiceHistoryRow[]));if(!data||data.length<500)break;
   }
  }
 }
 return new Map(inputs.map(input=>[input.id,matchInvoiceHistory(input,rows)]));
}
export async function loadInvoiceHistory(db:Db,input:InvoiceHistoryInput){
 const id=input.id||'incoming';return (await loadInvoiceHistoryBatch(db,[{...input,id}])).get(id)||[];
}
