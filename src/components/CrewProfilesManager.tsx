'use client';
import {useMemo,useState,useTransition} from 'react';
import {useRouter} from 'next/navigation';
import {saveCrewInvoiceIdentity,setCrewPortalAccess,syncCrewFromRentman,saveCrewAgreedRate} from '@/app/admin/crew-actions';
import {Search,Building2,Euro,ShieldCheck} from 'lucide-react';

type Rate={crew_member_id:string;valid_from:string;hourly_rate_eur:number;note:string|null};
type Member={
 id:string;rentman_crew_id:number;full_name:string;email:string|null;rentman_email:string|null;
 login_email_override:string|null;company_name:string|null;company_alias:string|null;
 invoice_email:string|null;active:boolean;portal_enabled:boolean;portal_deleted:boolean;manual_disabled:boolean;last_synced_at:string|null;
 login_state:string;contract_weekly_hours:number|null;contract_opening_balance:number|null;contract_start_week:string|null;rates:Rate[];
};
const loginLabels:Record<string,string>={active:'Eerder ingelogd',confirmed:'Login geactiveerd',invited:'Uitnodiging verstuurd',missing:'Geen inlogaccount'};
const money=(n:number)=>new Intl.NumberFormat('nl-NL',{style:'currency',currency:'EUR'}).format(n);
function CrewEditor({member,ratesAvailable,loginStatusAvailable}:{member:Member;ratesAvailable:boolean;loginStatusAvailable:boolean}){
 const router=useRouter();
 const [saving,startSaving]=useTransition();
 const [portalBusy,startPortalChange]=useTransition();
 const [rateBusy,startRateChange]=useTransition();
 const [message,setMessage]=useState<{ok:boolean;message:string}|null>(null);
 const [rateMessage,setRateMessage]=useState<{ok:boolean;message:string}|null>(null);
 const [rate,setRate]=useState('');
 const [effective,setEffective]=useState(new Date().toISOString().slice(0,10));
 const [rateNote,setRateNote]=useState('');
 const activeRate=member.rates.find(r=>r.valid_from<=new Date().toISOString().slice(0,10));
 function togglePortal(){
  if(portalBusy||saving)return;
  if(member.portal_enabled&&!window.confirm('Portaaltoegang voor '+member.full_name+' uitschakelen?'))return;
  startPortalChange(async()=>{
   try{
    const result=await setCrewPortalAccess(member.id,!member.portal_enabled);
    setMessage(result);
    if(result.ok)router.refresh();
   }catch{setMessage({ok:false,message:'Portaaltoegang kon niet worden aangepast.'});}
  });
 }
 function saveCompany(e:React.FormEvent<HTMLFormElement>){
  e.preventDefault();
  const data=new FormData(e.currentTarget);
  startSaving(async()=>{
   try{
    const result=await saveCrewInvoiceIdentity(data);
    setMessage(result);
    if(result.ok)router.refresh();
   }catch{setMessage({ok:false,message:'Bedrijfsgegevens konden niet worden opgeslagen.'});}
  });
 }
 function saveRate(){
  if(!ratesAvailable||rateBusy||saving)return;
  const data=new FormData();
  data.set('crew_member_id',member.id);data.set('hourly_rate_eur',rate);
  data.set('valid_from',effective);data.set('rate_note',rateNote);
  startRateChange(async()=>{
   try{
    const result=await saveCrewAgreedRate(data);
    setRateMessage(result);
    if(result.ok){setRate('');setRateNote('');router.refresh();}
   }catch{setRateMessage({ok:false,message:'Het tarief kon niet worden opgeslagen.'});}
  });
 }
 return <div className="crewProfileEditor crewAdminEditor">
  <div className="crewProfileIntro">
   <span className="crewProfileAvatar">{member.full_name?.trim().slice(0,1).toUpperCase()||'C'}</span>
   <div><h2>{member.full_name}</h2><p>Rentman #{member.rentman_crew_id} · {member.active?'Actief in planning':'Inactief in planning'}</p></div>
  </div>
  <div className="crewAdminQuickStatus">
   <span className={member.portal_enabled&&!member.manual_disabled?'good':'warn'}>Portaal {member.portal_enabled&&!member.manual_disabled?'aan':'uit'}</span>
   <span>{loginStatusAvailable?loginLabels[member.login_state]||'Status onbekend':'Loginstatus niet beschikbaar'}</span>
   <span>{activeRate?'Tarief '+money(activeRate.hourly_rate_eur)+'/uur':'Geen afgesproken tarief'}</span>
   {member.manual_disabled&&<span className="warn">Extra blokkade actief</span>}
  </div>
  <section className="crewAdminSection">
   <div className="crewAdminSectionTitle"><ShieldCheck size={16}/><strong>Portaaltoegang en inloggen</strong></div>
   <div className="crewProfileAccessControl">
    <div><strong>{member.portal_enabled?'Toegang ingeschakeld':'Toegang uitgeschakeld'}</strong>
     <small>Los van de actieve Rentman-status. Inloggen vereist daarnaast een geactiveerd account.</small>
    </div>
    <button type="button" className={'button '+(member.portal_enabled?'secondary':'orange')} onClick={togglePortal}
     disabled={portalBusy||saving||Boolean(member.manual_disabled&&!member.portal_enabled)}>
     {portalBusy?'Opslaan…':member.portal_enabled?'Toegang uitschakelen':'Toegang inschakelen'}
    </button>
   </div>
   <div className="crewAdminInfoGrid">
    <div><small>Login e-mailadres</small><strong>{member.login_email_override||member.email||'Niet ingesteld'}</strong></div>
    <div><small>Inlogaccount</small><strong>{loginStatusAvailable?loginLabels[member.login_state]||'Onbekend':'Niet beschikbaar'}</strong></div>
    <div><small>Rentman e-mailadres</small><strong>{member.rentman_email||'Niet ingesteld'}</strong></div>
    <div><small>Contracturen (info)</small><strong>{member.contract_weekly_hours===null?'Geen contract':member.contract_weekly_hours+' uur/week'}</strong></div>
    {member.contract_weekly_hours!==null&&<div><small>Beginsaldo · vanaf week</small><strong>{member.contract_opening_balance??0} uur · {member.contract_start_week||'Niet ingesteld'}</strong></div>}
   </div>
  </section>
  <form onSubmit={saveCompany} className="crewAdminSection crewAdminCompany">
   <input type="hidden" name="crew_member_id" value={member.id}/>
   <div className="crewAdminSectionTitle"><Building2 size={16}/><strong>Bedrijfs- en factuurgegevens</strong></div>
   <div className="crewProfileFields">
    <label><span>Bedrijfsnaam op factuur</span>
     <input className="input" name="company_name" maxLength={160} defaultValue={member.company_name||''} placeholder="Officiële handelsnaam"/></label>
    <label><span>Alternatieve bedrijfsnaam</span>
     <input className="input" name="company_alias" maxLength={160} defaultValue={member.company_alias||''} placeholder="Eventuele alias"/></label>
    <label><span>Factuur e-mailadres</span>
     <input className="input" name="invoice_email" type="email" maxLength={254} defaultValue={member.invoice_email||''} placeholder="facturen@bedrijf.nl"/></label>
   </div>
   <div className="crewAdminSaveRow"><small>Deze gegevens verbeteren de automatische factuurkoppeling.</small>
    <button type="submit" className="button secondary" disabled={saving}>{saving?'Opslaan…':'Gegevens opslaan'}</button>
   </div>
  </form>
  <section className="crewAdminSection">
   <div className="crewAdminSectionTitle"><Euro size={16}/><strong>Afgesproken uurtarief · inkoop excl. btw</strong></div>
   <p className="crewAdminHint">Tarief van deze freelancer, niet het verkoop- of kostentarief uit Rentman. Nieuwe afspraken krijgen een ingangsdatum; eerdere tarieven blijven bewaard voor factuurcontroles.</p>
   <div className="crewAdminRateFields">
    <label><span>Uurtarief (€)</span><input className="input" type="number" step="0.01" min="0.01" max="999"
     value={rate} onChange={e=>setRate(e.target.value)} placeholder={activeRate?String(activeRate.hourly_rate_eur).replace('.',','):'Bijv. 32,50'} disabled={!ratesAvailable}/></label>
    <label><span>Geldig vanaf</span><input className="input" type="date" value={effective} onChange={e=>setEffective(e.target.value)} disabled={!ratesAvailable}/></label>
    <button className="button orange" type="button" disabled={!ratesAvailable||rateBusy||!rate} onClick={saveRate}>
     {rateBusy?'Opslaan…':'Tarief vastleggen'}</button>
   </div>
   {!ratesAvailable&&<p className="error">De tarieftabel is nog niet geactiveerd in SHAKENSTYLE Supabase. Bestaande crewgegevens blijven beschikbaar.</p>}
   {member.rates.length>0&&<div className="crewAdminRateHistory">
    <strong>Tariefhistorie</strong>
    {member.rates.map(r=><div key={r.valid_from}>
     <span>Vanaf {new Date(r.valid_from+'T12:00:00Z').toLocaleDateString('nl-NL')}</span>
     <strong>{money(r.hourly_rate_eur)} / uur</strong>
     {r.note&&<small title={r.note}>{r.note}</small>}
    </div>)}
   </div>}
   <label className="crewAdminRateNote"><span>Toelichting (optioneel)</span>
    <input className="input" value={rateNote} onChange={e=>setRateNote(e.target.value)} maxLength={300} disabled={!ratesAvailable} placeholder="Bijv. nieuw tarief vanaf december"/></label>
   {rateMessage&&<p role={rateMessage.ok?'status':'alert'} className={'crewProfileMessage '+(rateMessage.ok?'success':'error')}>{rateMessage.message}</p>}
  </section>
  <small className="crewAdminSync">Laatste Rentman-synchronisatie: {member.last_synced_at?new Date(member.last_synced_at).toLocaleDateString('nl-NL'):'onbekend'}. Wijzigingen in dit scherm wijzigen geen Rentman-data.</small>
  {message&&<p role={message.ok?'status':'alert'} className={'crewProfileMessage '+(message.ok?'success':'error')}>{message.message}</p>}
 </div>;
}
export default function CrewProfilesManager({members,ratesAvailable,loginStatusAvailable}:{
 members:Member[];ratesAvailable:boolean;loginStatusAvailable:boolean;
}){
 const router=useRouter();
 const [syncing,startSync]=useTransition();
 const [syncMessage,setSyncMessage]=useState<{ok:boolean;message:string}|null>(null);
 const [query,setQuery]=useState('');
 const [filter,setFilter]=useState<'all'|'portal'>('all');
 const [selectedId,setSelectedId]=useState(members.find(m=>m.portal_enabled&&!m.portal_deleted)?.id||members[0]?.id||'');
 const filtered=useMemo(()=>{
  const q=query.trim().toLowerCase();
  return members.filter(m=>!m.portal_deleted&&(filter==='all'||(m.portal_enabled&&!m.manual_disabled)))
   .filter(m=>!q||[m.full_name,m.company_name,m.company_alias,m.email,m.rentman_email,m.invoice_email]
    .some(v=>(v||'').toLowerCase().includes(q)));
 },[members,filter,query]);
 const selected=filtered.find(m=>m.id===selectedId)||filtered[0];
 const incomplete=members.filter(m=>!m.portal_deleted&&(!m.company_name||!m.invoice_email||!m.rates.length)).length;
 return <div className="crewProfilesWorkspace">
  <aside className="crewProfileList">
   <header><h2>Crew</h2><span>{members.filter(m=>!m.portal_deleted).length} profielen</span></header>
   <div className="crewProfileSyncTools">
    <button type="button" className="button secondary" disabled={syncing} onClick={()=>{
     startSync(async()=>{
      setSyncMessage(null);
      try{
       const result=await syncCrewFromRentman();
       setSyncMessage(result);
       if(result.ok)router.refresh();
      }catch{setSyncMessage({ok:false,message:'Crewleden ophalen mislukt.'});}
     });
    }}>{syncing?'Ophalen…':'Synchroniseer met Rentman'}</button>
    {syncMessage&&<p className={syncMessage.ok?'good':'error'} role={syncMessage.ok?'status':'alert'}>{syncMessage.message}</p>}
   </div>
   <div className="crewProfileFilters">
    <div className="crewProfileSearch"><Search size={15}/><input type="search" placeholder="Zoek naam, bedrijf of e-mail…" value={query} onChange={e=>setQuery(e.target.value)}/></div>
    <div className="crewProfileToggle">
     <button type="button" className={filter==='all'?'active':''} onClick={()=>setFilter('all')}>Alle crew</button>
     <button type="button" className={filter==='portal'?'active':''} onClick={()=>setFilter('portal')}>Portaal actief</button>
    </div>
   </div>
   <div className="crewProfileRows">{filtered.map(m=><button type="button" key={m.id} onClick={()=>setSelectedId(m.id)}
    className={'crewProfileRow '+(selected?.id===m.id?'selected':'')}>
    <span className="crewProfileAvatar small">{m.full_name?.trim().charAt(0).toUpperCase()||'C'}</span>
    <span><strong>{m.full_name}</strong><small>{m.company_name||m.invoice_email||'Geen factuurgegevens'}</small></span>
    <span className={'crewAdminDot '+(m.portal_enabled&&!m.manual_disabled?'good':'')} title={m.portal_enabled?'Portaal actief':'Portaal uit'}/>
   </button>)}
    {!filtered.length?<p className="crewProfileEmpty">Geen crewleden gevonden.</p>:null}
   </div>
  </aside>
  <section className="crewProfileContent">
   {incomplete>0&&<div className="crewProfileBanner"><Building2 size={16}/><span>{incomplete} crewprofielen zonder complete factuurgegevens of tariefafspraak.</span></div>}
   {selected?<CrewEditor key={selected.id} member={selected} ratesAvailable={ratesAvailable} loginStatusAvailable={loginStatusAvailable}/>:<div className="notice">Selecteer een crewlid.</div>}
  </section>
 </div>;
}
