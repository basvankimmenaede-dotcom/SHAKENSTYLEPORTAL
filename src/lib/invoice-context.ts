import 'server-only';
import {createAdminClient} from '@/lib/supabase/admin';
import {historicalMatches,type HistoricalIdentity} from './invoice-identity';
import {invoiceWorkDate,uniqueLocationProject} from './invoice-project-suggestion';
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

/** A read-only suggestion for a clearly dated, unnumbered work row. No roster or project mutation. */
export async function suggestUnnumberedProject(admin:Db,crewId:number|null,source:string){
 const date=invoiceWorkDate(source);
 if(!date||!crewId||!Number.isSafeInteger(crewId)||!process.env.RENTMAN_API_TOKEN)return null;
 const api='https://api.rentman.net',headers={Authorization:'Bearer '+process.env.RENTMAN_API_TOKEN,Accept:'application/json'},signal=AbortSignal.timeout(6000);
 try{
  const nextDate=new Date(Date.parse(date+'T12:00:00Z')+86400000).toISOString().slice(0,10);
  const qs=new URLSearchParams({fields:'id,crewmember,function,planperiod_start,planperiod_end',expand:'function',crewmember:'/crew/'+crewId,'planperiod_start[lte]':nextDate+'T00:00:00+00:00','planperiod_end[gte]':date+'T00:00:00+00:00',limit:'100'});
  const response=await fetch(api+'/projectcrew?'+qs,{headers,signal,cache:'no-store'});
  if(!response.ok)return null;
  const result=await response.json() as {data?:{crewmember?:string|{id?:number};function?:{project?:string};planperiod_start?:string;planperiod_end?:string}[];next_page_url?:string|null};
  if(result.next_page_url||!Array.isArray(result.data))return null;
  const format=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Amsterdam',year:'numeric',month:'2-digit',day:'2-digit'});
  const ids=[...new Set(result.data.filter(x=>{
   const member=typeof x.crewmember==='string'?Number(x.crewmember.match(/\d+$/)?.[0]):Number(x.crewmember?.id);
   return member===crewId&&x.planperiod_start&&Number.isFinite(Date.parse(x.planperiod_start))&&format.format(new Date(x.planperiod_start))===date;
  }).map(x=>Number(x.function?.project?.match(/\d+$/)?.[0])).filter(n=>Number.isSafeInteger(n)&&n>0))];
  if(!ids.length||ids.length>8)return null;
  const projects=await Promise.all(ids.map(async id=>{
   const res=await fetch(api+'/projects/'+id+'?fields=id,number,name,location&expand=location',{headers,signal,cache:'no-store'});
   if(!res.ok)return null;
   const body=await res.json() as {data?:{id:number;number:number|string;name:string;location?:{name?:string;displayname?:string;visit_city?:string}|null}};
   const p=body.data;if(!p||p.id!==id||!/^\d{4,8}$/.test(String(p.number)))return null;
   return {id,number:String(p.number),name:p.name||'',location:[p.location?.name,p.location?.displayname,p.location?.visit_city].filter(Boolean).join(' ')};
  }));
  if(projects.some(p=>!p))return null;
  const possible=uniqueLocationProject(source,projects.filter((p):p is NonNullable<typeof p>=>Boolean(p)));
  if(!possible)return null;
  const p=projects.find(x=>x?.number===possible.number)!;
  const {error}=await admin.from('crew_invoice_project_catalog').upsert({rentman_project_id:p.id,project_number:p.number,project_name:p.name,updated_at:new Date().toISOString()},{onConflict:'rentman_project_id'});
  return error?null:possible;
 }catch{return null;}
}
