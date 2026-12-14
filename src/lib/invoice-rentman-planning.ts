export type RentmanInvoiceShift={id:number;role:string;startsAt:string|null;endsAt:string|null;minutes:number|null;usageStart:string|null;usageEnd:string|null};
export type RentmanInvoiceProject={number:string;name:string|null;status:'ok'|'unknown_project'|'unavailable';shifts:RentmanInvoiceShift[]};
type Ref={id?:number|string;name?:string;displayname?:string;usageperiod_start?:string|null;usageperiod_end?:string|null};
type RawAssignment={id:number;crewmember?:Ref|string|number|null;function?:Ref|null;planperiod_start?:string|null;planperiod_end?:string|null};
const refId=(value:unknown)=>typeof value==='number'?value:typeof value==='string'?Number(value.match(/\d+$/)?.[0]):value&&typeof value==='object'&&'id' in value?Number(value.id):NaN;
function iso(value:unknown):string|null{
 if(typeof value!=='string'||!/(?:Z|[+-]\d{2}:\d{2})$/i.test(value)||!Number.isFinite(Date.parse(value)))return null;
 return value;
}
export function normalizeInvoiceRentmanShifts(rows:RawAssignment[],crewId:number):RentmanInvoiceShift[]{
 const seen=new Set<number>();
 return rows.filter(row=>refId(row.crewmember)===crewId).flatMap(row=>{
  if(!Number.isSafeInteger(row.id)||seen.has(row.id))return [];seen.add(row.id);
  const startsAt=iso(row.planperiod_start),endsAt=iso(row.planperiod_end);
  const ms=startsAt&&endsAt?Date.parse(endsAt)-Date.parse(startsAt):null;
  return [{id:row.id,role:String(row.function?.displayname||row.function?.name||'Dienst'),startsAt,endsAt,minutes:ms!==null&&ms>=0?Math.round(ms/60000):null,usageStart:iso(row.function?.usageperiod_start),usageEnd:iso(row.function?.usageperiod_end)}];
 }).sort((a,b)=>(a.startsAt?Date.parse(a.startsAt):Infinity)-(b.startsAt?Date.parse(b.startsAt):Infinity)||a.id-b.id);
}
