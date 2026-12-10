import Link from 'next/link';
import {requireAdmin} from '@/lib/auth';
import {createAdminClient} from '@/lib/supabase/admin';
import CrewProfilesManager from '@/components/CrewProfilesManager';

export const dynamic='force-dynamic';
type Agreement={crew_member_id:string;valid_from:string;hourly_rate_eur:number;note:string|null};
export default async function CrewProfilesPage(){
 await requireAdmin();
 const admin=createAdminClient();
 const [profiles,rates,contracts,first]=await Promise.all([
  admin.from('crew_portal_members')
   .select('id,rentman_crew_id,full_name,email,rentman_email,login_email_override,company_name,company_alias,invoice_email,active,portal_enabled,portal_deleted,manual_disabled,last_synced_at')
   .order('full_name',{ascending:true}),
  admin.from('crew_agreed_hourly_rates')
   .select('crew_member_id,valid_from,hourly_rate_eur,note').order('valid_from',{ascending:false}).limit(5000),
  admin.from('staff_hour_contracts').select('rentman_crew_id,weekly_hours,opening_balance_hours,tracking_start_week,is_active').eq('is_active',true),
  admin.auth.admin.listUsers({page:1,perPage:200})
 ]);
 const accounts=[...(first.data?.users||[])];
 let page=2;
 while(first.error===null&&accounts.length&&accounts.length%200===0&&page<=20){
  const next=await admin.auth.admin.listUsers({page,perPage:200});
  if(next.error||!next.data?.users?.length)break;
  accounts.push(...next.data.users);
  if(next.data.users.length<200)break;
  page++;
 }
 const authByEmail=new Map(accounts.filter(account=>account.email)
  .map(account=>[account.email!.trim().toLowerCase(),account]));
 const agreements=new Map<string,Agreement[]>();
 for(const rate of (rates.data||[]) as Agreement[]){
  const group=agreements.get(rate.crew_member_id)||[];
  group.push({crew_member_id:rate.crew_member_id,valid_from:rate.valid_from,
   hourly_rate_eur:Number(rate.hourly_rate_eur),note:rate.note});
  agreements.set(rate.crew_member_id,group);
 }
 const contractByCrew=new Map((contracts.data||[]).map(x=>[Number(x.rentman_crew_id),x]));
 const members=(profiles.data||[]).map(m=>{
  const loginEmail=String(m.login_email_override||m.email||'').trim().toLowerCase();
  const account=authByEmail.get(loginEmail);
  const loginState=!account?'missing':account.last_sign_in_at?'active':account.confirmed_at?'confirmed':'invited';
  return {
   id:m.id,rentman_crew_id:Number(m.rentman_crew_id),full_name:m.full_name,
   email:m.email||null,rentman_email:m.rentman_email||null,login_email_override:m.login_email_override||null,
   company_name:m.company_name||null,company_alias:m.company_alias||null,invoice_email:m.invoice_email||null,
   active:Boolean(m.active),portal_enabled:Boolean(m.portal_enabled),portal_deleted:Boolean(m.portal_deleted),
   manual_disabled:Boolean(m.manual_disabled),last_synced_at:m.last_synced_at||null,
   login_state:loginState,contract_weekly_hours:contractByCrew.has(Number(m.rentman_crew_id))?Number(contractByCrew.get(Number(m.rentman_crew_id))?.weekly_hours):null,
   contract_opening_balance:contractByCrew.has(Number(m.rentman_crew_id))?Number(contractByCrew.get(Number(m.rentman_crew_id))?.opening_balance_hours||0):null,
   contract_start_week:contractByCrew.get(Number(m.rentman_crew_id))?.tracking_start_week||null,
   rates:agreements.get(m.id)||[]
  };
 });
 return <main className="container usersAdminPage">
  <section className="usersAdminHeader">
   <div><span className="usersAdminEyebrow">Personeel</span><h1>Crewadministratie</h1>
    <p>Alle crewgegevens op één plek: Rentman-profiel, portaaltoegang, inlogstatus, bedrijfsgegevens en afgesproken uurtarief.</p></div>
   <Link href="/planning/crew-invoices" className="button secondary">Crewfacturen bekijken</Link>
  </section>
  {profiles.error?<div className="error">Crewprofielen konden niet worden geladen.</div>:
   <CrewProfilesManager members={members} ratesAvailable={!rates.error} loginStatusAvailable={!first.error}/>}
 </main>;
}
