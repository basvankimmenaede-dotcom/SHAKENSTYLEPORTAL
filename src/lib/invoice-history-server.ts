import 'server-only';
import {createAdminClient} from '@/lib/supabase/admin';
import {matchInvoiceHistory,type InvoiceHistoryInput,type InvoiceHistoryRow} from './invoice-history';
type Db=ReturnType<typeof createAdminClient>;
export async function loadInvoiceHistory(db:Db,input:InvoiceHistoryInput){
 const party=input.crew_member_id||input.supplier_id;if(!party)return [];
 const column=input.crew_member_id?'crew_member_id':'supplier_id';
 const all:InvoiceHistoryRow[]=[];
 // Read the same supplier's complete history, including rejected documents; no page-dependent duplicate check.
 for(let start=0;;start+=500){
  const {data,error}=await db.from('crew_invoices')
   .select('id,crew_member_id,supplier_id,invoice_number,invoice_date,total_amount,status,project_numbers,project_lines')
   .eq(column,party).order('id').range(start,start+499);
  if(error)throw new Error('Factuurhistorie kon niet worden gecontroleerd.');
  all.push(...((data||[]) as InvoiceHistoryRow[]));
  if(!data||data.length<500)break;
 }
 return matchInvoiceHistory(input,all);
}
