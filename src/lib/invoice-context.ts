import 'server-only';
import {createAdminClient} from '@/lib/supabase/admin';
import {historicalMatches,type HistoricalIdentity} from './invoice-identity';
type Db=ReturnType<typeof createAdminClient>;
export async function priorApprovedIdentities(admin:Db):Promise<HistoricalIdentity[]>{
 const {data:invoices,error}=await admin.from('crew_invoices').select('id,crew_member_id')
  .eq('status','approved').not('crew_member_id','is',null).order('updated_at',{ascending:false}).limit(500);
 if(error||!invoices?.length)return [];
 const byId=new Map(invoices.map(x=>[x.id,String(x.crew_member_id)]));
 const ids=[...byId.keys()];const out:HistoricalIdentity[]=[];
 for(let i=0;i<ids.length;i+=100){
  const {data,error}=await admin.from('invoice_pdf_extractions').select('linked_invoice_id,text_preview')
   .eq('status','linked').in('linked_invoice_id',ids.slice(i,i+100));
  if(error)continue;
  for(const x of data||[]){const memberId=byId.get(x.linked_invoice_id);if(memberId&&x.text_preview)out.push({memberId,text:x.text_preview});}
 }
 return out;
}
/** A confirmed supplier link is useful even if the financial invoice was rejected.
 * It remains weaker evidence than an approved invoice and is never a payment decision. */
export async function priorConfirmedIdentities(admin:Db):Promise<HistoricalIdentity[]>{
 const {data:invoices,error}=await admin.from('crew_invoices').select('id,crew_member_id')
  .neq('status','approved').not('crew_member_id','is',null).order('updated_at',{ascending:false}).limit(500);
 if(error||!invoices?.length)return [];
 const byId=new Map(invoices.map(x=>[x.id,String(x.crew_member_id)]));
 const ids=[...byId.keys()];const out:HistoricalIdentity[]=[];
 for(let i=0;i<ids.length;i+=100){
  const {data,error}=await admin.from('invoice_pdf_extractions').select('linked_invoice_id,text_preview')
   .eq('status','linked').not('reviewed_at','is',null).in('linked_invoice_id',ids.slice(i,i+100));
  if(error)continue;
  for(const x of data||[]){const memberId=byId.get(x.linked_invoice_id);if(memberId&&x.text_preview)out.push({memberId,text:x.text_preview});}
 }
 return out;
}
export {historicalMatches};
export async function plannedCrewIds(admin:Db,numbers:string[],members:{id:string;rentman_crew_id:number|null}[]){
 if(!numbers.length)return [];
 const {data:catalog}=await admin.from('crew_invoice_project_catalog').select('rentman_project_id').in('project_number',numbers.slice(0,8));
 const ids=(catalog||[]).map(x=>Number(x.rentman_project_id)).filter(Number.isSafeInteger);
 if(!ids.length)return [];
 const {data:assignments}=await admin.from('crew_portal_assignments').select('crew_member_id').in('rentman_project_id',ids);
 const result=new Set<string>((assignments||[]).map(x=>String(x.crew_member_id)));
 if(process.env.RENTMAN_API_TOKEN){
  const rows=await Promise.all(ids.map(async id=>{
   try{
    const response=await fetch('https://api.rentman.net/projects/'+id+'/projectcrew?fields=id,crewmember&limit=300',{headers:{Authorization:'Bearer '+process.env.RENTMAN_API_TOKEN,Accept:'application/json'},cache:'no-store',signal:AbortSignal.timeout(5000)});
    if(!response.ok)return [];
    const json=await response.json() as {data?:{crewmember?:string|{id?:number}}[]};
    return (json.data||[]).map(x=>typeof x.crewmember==='string'?Number(x.crewmember.match(/\d+$/)?.[0]):Number(x.crewmember?.id)).filter(Number.isSafeInteger);
   }catch{return [];}
  }));
  const rentmanIds=new Set(rows.flat());for(const member of members)if(member.rentman_crew_id!==null&&rentmanIds.has(Number(member.rentman_crew_id)))result.add(member.id);
 }
 return [...result];
}
