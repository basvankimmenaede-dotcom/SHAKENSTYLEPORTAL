export type RentmanInvoiceShift={id:number;role:string;startsAt:string|null;endsAt:string|null;minutes:number|null;usageStart:string|null;usageEnd:string|null};
export type RentmanInvoiceProject={number:string;name:string|null;status:'ok'|'unknown_project'|'unavailable';shifts:RentmanInvoiceShift[]};
type Ref={id?:number|string;name?:string;displayname?:string;usageperiod_start?:string|null;usageperiod_end?:string|null};
export type RawAssignment={id:number;crewmember?:Ref|string|number|null;function?:Ref|null;planperiod_start?:string|null;planperiod_end?:string|null};
export const rentmanCrewRefId=(value:unknown)=>typeof value==='number'?value:typeof value==='string'?Number(value.match(/\d+$/)?.[0]):value&&typeof value==='object'&&'id' in value?Number(value.id):NaN;
function iso(value:unknown):string|null{
 if(typeof value!=='string'||!/(?:Z|[+-]\d{2}:\d{2})$/i.test(value)||!Number.isFinite(Date.parse(value)))return null;
 return value;
}
export function normalizeInvoiceRentmanShifts(rows:RawAssignment[],crewId:number):RentmanInvoiceShift[]{
 const seen=new Set<number>();
 return rows.filter(row=>rentmanCrewRefId(row.crewmember)===crewId).flatMap(row=>{
  if(!Number.isSafeInteger(row.id)||seen.has(row.id))return [];seen.add(row.id);
  const startsAt=iso(row.planperiod_start),endsAt=iso(row.planperiod_end);
  const ms=startsAt&&endsAt?Date.parse(endsAt)-Date.parse(startsAt):null;
  return [{id:row.id,role:String(row.function?.displayname||row.function?.name||'Dienst'),startsAt,endsAt,minutes:ms!==null&&ms>=0?Math.round(ms/60000):null,usageStart:iso(row.function?.usageperiod_start),usageEnd:iso(row.function?.usageperiod_end)}];
 }).sort((a,b)=>(a.startsAt?Date.parse(a.startsAt):Infinity)-(b.startsAt?Date.parse(b.startsAt):Infinity)||a.id-b.id);
}

export type InvoicePlanningEvidence='planned'|'not_planned'|'unverified';
/** A successful, complete live lookup is required for either a positive or negative claim. */
export function invoicePlanningEvidence(project:RentmanInvoiceProject|undefined):InvoicePlanningEvidence{
 if(!project||project.status!=='ok')return 'unverified';
 if(!project.shifts.length)return 'not_planned';
 return project.shifts.some(s=>s.startsAt&&s.endsAt&&s.minutes!==null&&s.minutes>0)?'planned':'unverified';
}
export function rentmanPlanningApprovalReview(projectNumbers:string[],projects:RentmanInvoiceProject[]){
 const differences:string[]=[],confirmed:string[]=[];
 const numbers=[...new Set(projectNumbers)];
 if(!numbers.length)differences.push('Geen projectnummer gekoppeld: de persoonlijke Rentman-planning kan niet worden bevestigd.');
 for(const number of numbers){
  const project=projects.find(p=>p.number===number);
  const evidence=invoicePlanningEvidence(project);
  if(evidence==='planned')confirmed.push('#'+number+' (persoonlijke Rentman-dienst '+project!.shifts.filter(s=>s.startsAt&&s.endsAt&&s.minutes!==null&&s.minutes>0).map(s=>String(s.id)).join(', ')+')');
  else if(evidence==='not_planned')differences.push('Bartender staat niet ingepland in Rentman op project #'+number+'. Controleer een eventuele vervanging of fout projectnummer.');
  else differences.push('Persoonlijke Rentman-planning op project #'+number+' kon niet worden bevestigd. Controleer het project en de bartender handmatig.');
 }
 return {differences,confirmed};
}
