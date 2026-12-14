import 'server-only';
import {createAdminClient} from '@/lib/supabase/admin';
import {normalizeInvoiceRentmanShifts,rentmanCrewRefId,type RentmanInvoiceProject} from './invoice-rentman-planning';
const origin='https://api.rentman.net';
async function getProjectShifts(id:number,crewId:number,signal:AbortSignal){
 const token=process.env.RENTMAN_API_TOKEN;if(!token)throw Error('Rentman niet ingesteld.');
 const query=new URLSearchParams({fields:'id,crewmember,function,planperiod_start,planperiod_end,hours_planned',expand:'function,crewmember',limit:'300'});
 let url:string|null=origin+'/projects/'+id+'/projectcrew?'+query.toString();
 const seen=new Set<string>();const rows:Parameters<typeof normalizeInvoiceRentmanShifts>[0]=[];
 while(url){
  const next=new URL(url,origin);
  if(next.origin!==origin||seen.has(next.href)||seen.size>=20)throw Error('Onvolledige Rentman-planning.');
  seen.add(next.href);
  const response:Response=await fetch(next.href,{headers:{Authorization:'Bearer '+token,Accept:'application/json'},cache:'no-store',signal});
  if(!response.ok)throw Error('Rentman-planning niet beschikbaar.');
  const result=await response.json() as {data?:Parameters<typeof normalizeInvoiceRentmanShifts>[0];next_page_url?:string|null};
  if(!Array.isArray(result.data))throw Error('Ongeldige Rentman-planning.');
  if(result.data.some(row=>!Number.isSafeInteger(row.id)||row.id<=0||!Number.isSafeInteger(rentmanCrewRefId(row.crewmember))||rentmanCrewRefId(row.crewmember)<=0))throw Error('Rentman-diensten bevatten onvolledige crewgegevens.');
  rows.push(...result.data);url=result.next_page_url||null;
 }
 return normalizeInvoiceRentmanShifts(rows,crewId);
}

/** Shared live verification for the panel and for both approval steps. Never use cached local assignments as proof. */
export async function loadLiveInvoicePlanning(db:ReturnType<typeof createAdminClient>,memberId:string,projectNumbers:string[]):Promise<RentmanInvoiceProject[]>{
 const numbers=[...new Set(projectNumbers)];
 if(!numbers.length)return [];
 if(numbers.length>15||numbers.some(n=>!/^\d{4,8}$/.test(n)))return numbers.map(number=>({number,name:null,status:'unknown_project',shifts:[]}));
 const [member,catalog]=await Promise.all([db.from('crew_portal_members').select('rentman_crew_id').eq('id',memberId).maybeSingle(),db.from('crew_invoice_project_catalog').select('project_number,project_name,rentman_project_id').in('project_number',numbers)]);
 if(member.error||catalog.error)throw Error('Projectkoppeling kon niet worden geladen.');
 const crewId=Number(member.data?.rentman_crew_id);
 const projects:RentmanInvoiceProject[]=[];
 const signal=AbortSignal.timeout(9000);
 for(let i=0;i<numbers.length;i+=4){
  const batch=await Promise.all(numbers.slice(i,i+4).map(async(number):Promise<RentmanInvoiceProject>=>{
   const matches=(catalog.data||[]).filter(p=>p.project_number===number);const p=matches.length===1?matches[0]:null;
   if(!p||!Number.isSafeInteger(Number(p.rentman_project_id))||Number(p.rentman_project_id)<=0)return {number,name:null,status:'unknown_project',shifts:[]};
   if(!Number.isSafeInteger(crewId)||crewId<=0)return {number,name:p.project_name,status:'unavailable',shifts:[]};
   try{return {number,name:p.project_name,status:'ok',shifts:await getProjectShifts(Number(p.rentman_project_id),crewId,signal)};}
   catch{return {number,name:p.project_name,status:'unavailable',shifts:[]};}
  }));projects.push(...batch);
 }
 return projects;
}
