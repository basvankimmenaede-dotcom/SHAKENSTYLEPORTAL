
import 'server-only';
import { unstable_cache } from 'next/cache';
import { getTvAgendaSnapshot } from './rentman-planning-tv';
import { getPlanningProjectVehicles } from './rentman';
import { addCalendarDays, amsterdamDayStart, rentmanReferenceId } from './planning-tv';
import { vehicleTiming } from './planning-tv-day';
import { warehouseProjects, remainingItems, type WarehouseFolder, type WarehouseEquipment, type WarehouseLine, type WarehouseSnapshot, type WarehouseProject } from './planning-tv-warehouse';

const base='https://api.rentman.net';
async function list<T>(endpoint:string,query:Record<string,string>,signal:AbortSignal):Promise<T[]>{
 const token=process.env.RENTMAN_API_TOKEN;if(!token)throw new Error('Rentman ontbreekt.');
 let next:string|null=endpoint+'?'+new URLSearchParams({...query,limit:'1500'});
 const seen=new Set<string>(),result:T[]=[];
 while(next){
  const url:URL=new URL(next,base);
  if(url.origin!==base||url.pathname!==endpoint||seen.has(url.href)||seen.size>=100)throw new Error('Ongeldige Rentman-paginering.');
  seen.add(url.href);
  const response=await fetch(url,{headers:{Authorization:'Bearer '+token,Accept:'application/json'},cache:'no-store',redirect:'error',signal});
  if(!response.ok)throw new Error('Rentman '+response.status);
  const data=await response.json();
  if(!Array.isArray(data.data)||(data.itemCount!==undefined&&data.itemCount!==data.data.length))throw new Error('Onvolledige Rentman-gegevens.');
  result.push(...data.data);
  if(data.next_page_url!=null&&typeof data.next_page_url!=='string')throw new Error('Onvolledige Rentman-paginering.');
  next=data.next_page_url??null;
 }
 return result;
}
const catalog=unstable_cache(async()=>{
 const signal=AbortSignal.timeout(25000);
 const [equipment,folders]=await Promise.all([
  list<WarehouseEquipment>('/equipment',{fields:'id,folder,is_physical,is_combination'},signal),
  list<WarehouseFolder>('/folders',{fields:'id,name,parent,order',itemtype:'equipment'},signal)
 ]);
 return {equipment,folders};
},['warehouse-tv-catalog-v1'],{revalidate:300});

export async function loadWarehouseSnapshot(date:string):Promise<WarehouseSnapshot>{
 const [agenda,reference,bookings]=await Promise.all([getTvAgendaSnapshot(),catalog(),getPlanningProjectVehicles()]);
 const projects=warehouseProjects(agenda,date);
 const windowStart=amsterdamDayStart(date),windowEnd=amsterdamDayStart(addCalendarDays(date,7));
 const signal=AbortSignal.timeout(35000);
 const result:WarehouseProject[]=[];
 for(let i=0;i<projects.length;i+=5){
  const batch=await Promise.all(projects.slice(i,i+5).map(async p=>{
   const linked=bookings.flatMap(b=>{
    if(rentmanReferenceId(b.function?.project,['projects'])!==p.id)return [];
    const name=b.vehicle?.name||b.vehicle?.displayname;
    if(!name||/eigen\s*vervoer/i.test(name))return [];
    const timing=vehicleTiming(b);
    if(!timing||timing.start>=windowEnd||timing.end<=windowStart)return [];
    return [{name,start:timing.start}];
   }).sort((a,b)=>a.start-b.start);
   const basic={id:p.id,number:p.number,name:p.name,start:p.start,vehicles:[...new Set(linked.map(x=>x.name))],departure:linked.length?new Date(linked[0].start).toISOString():null};
   try{
    const lines=await list<WarehouseLine>('/projects/'+p.id+'/projectequipment',{fields:'id,name,equipment,parent,quantity_total,is_option,equipment_status_quantities'},signal);
    return {...basic,...remainingItems(lines,reference.equipment,reference.folders),issue:null};
   }catch{return {...basic,items:[],hasMaterials:false,issue:'Materialen niet volledig opgehaald'};}
  }));
  result.push(...batch);
 }
 // A failed refresh must not replace a previously complete snapshot.
 if(result.some(p=>p.issue))throw new Error('Niet alle materiaallijsten zijn bijgewerkt.');
 return {date,fetchedAt:new Date().toISOString(),projects:result};
}
export const getWarehouseSnapshot=unstable_cache(loadWarehouseSnapshot,['warehouse-tv-snapshot-v1'],{revalidate:30});
