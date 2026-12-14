import {NextRequest,NextResponse} from 'next/server';
import {createClient} from '@/lib/supabase/server';
import {createAdminClient} from '@/lib/supabase/admin';
import {getUserPermissionLevel,permissionAtLeast} from '@/lib/auth';
import {normalizeInvoiceRentmanShifts,type RentmanInvoiceProject} from '@/lib/invoice-rentman-planning';
export const runtime='nodejs';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const origin='https://api.rentman.net';
async function getProjectShifts(id:number,crewId:number){
 const token=process.env.RENTMAN_API_TOKEN;if(!token)throw Error('Rentman niet ingesteld.');
 const query=new URLSearchParams({fields:'id,crewmember,function,planperiod_start,planperiod_end,hours_planned',expand:'function,crewmember',limit:'300'});
 let url:string|null=origin+'/projects/'+id+'/projectcrew?'+query.toString();
 const seen=new Set<string>();const rows:Parameters<typeof normalizeInvoiceRentmanShifts>[0]=[];
 const signal=AbortSignal.timeout(9000);
 while(url){
  const next=new URL(url,origin);
  if(next.origin!==origin||seen.has(next.href)||seen.size>=20)throw Error('Onvolledige Rentman-planning.');
  seen.add(next.href);
  const response:Response=await fetch(next.href,{headers:{Authorization:'Bearer '+token,Accept:'application/json'},cache:'no-store',signal});
  if(!response.ok)throw Error('Rentman-planning niet beschikbaar.');
  const result=await response.json() as {data?:Parameters<typeof normalizeInvoiceRentmanShifts>[0];next_page_url?:string|null};
  if(!Array.isArray(result.data))throw Error('Ongeldige Rentman-planning.');
  rows.push(...result.data);url=result.next_page_url||null;
 }
 return normalizeInvoiceRentmanShifts(rows,crewId);
}
export async function POST(request:NextRequest){
 try{const source=new URL(request.headers.get('origin')||'invalid');if(source.protocol!=='https:'||![request.nextUrl.host,request.headers.get('host')].includes(source.host))return NextResponse.json({error:'Ongeldige herkomst.'},{status:403});}
 catch{return NextResponse.json({error:'Ongeldige herkomst.'},{status:403});}
 const client=await createClient();const {data:{user}}=await client.auth.getUser();
 if(!user)return NextResponse.json({error:'Log opnieuw in.'},{status:401});
 const {data:profile}=await client.from('profiles').select('role').eq('id',user.id).maybeSingle();
 const permission=await getUserPermissionLevel(client,user.id,'billing');
 if(profile?.role!=='admin'&&!permissionAtLeast(permission,'view'))return NextResponse.json({error:'Geen toestemming.'},{status:403});
 const b=await request.json().catch(()=>null);
 const numbers:string[]=Array.isArray(b?.projectNumbers)?[...new Set<string>(b.projectNumbers.map(String))]:[];
 if(typeof b?.memberId!=='string'||!uuid.test(b.memberId)||!numbers.length||numbers.length>15||numbers.some(n=>!/^\d{4,8}$/.test(n)))return NextResponse.json({error:'Ongeldige bartender of projectnummers.'},{status:400});
 const db=createAdminClient();
 const [member,catalog]=await Promise.all([db.from('crew_portal_members').select('rentman_crew_id').eq('id',b.memberId).maybeSingle(),db.from('crew_invoice_project_catalog').select('project_number,project_name,rentman_project_id').in('project_number',numbers)]);
 if(member.error||catalog.error)return NextResponse.json({error:'Projectkoppeling kon niet worden geladen.'},{status:503});
 const crewId=Number(member.data?.rentman_crew_id);
 if(!Number.isSafeInteger(crewId)||crewId<=0)return NextResponse.json({error:'Deze bartender heeft geen Rentman-koppeling.'},{status:422});
 const projects:RentmanInvoiceProject[]=[];
 // Bounded parallelism: only fetch selected projects when a detail is opened.
 for(let i=0;i<numbers.length;i+=4){
  const batch=await Promise.all(numbers.slice(i,i+4).map(async(number):Promise<RentmanInvoiceProject>=>{
   const matches=(catalog.data||[]).filter(p=>p.project_number===number);const p=matches.length===1?matches[0]:null;
   if(!p||!Number.isSafeInteger(Number(p.rentman_project_id))||Number(p.rentman_project_id)<=0)return {number,name:null,status:'unknown_project',shifts:[]};
   try{return {number,name:p.project_name,status:'ok',shifts:await getProjectShifts(Number(p.rentman_project_id),crewId)};}
   catch{return {number,name:p.project_name,status:'unavailable',shifts:[]};}
  }));projects.push(...batch);
 }
 return NextResponse.json({projects},{headers:{'Cache-Control':'private, no-store'}});
}
