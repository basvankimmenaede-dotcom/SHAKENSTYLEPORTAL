
import 'server-only';
import { unstable_cache } from 'next/cache';
import { getTvAgendaSnapshot } from './rentman-planning-tv';
import { type RentmanPlanningProjectVehicle } from './rentman';
import { addCalendarDays, amsterdamDayStart } from './planning-tv';
import { vehicleTiming } from './planning-tv-day';
import { warehouseProjects, remainingItems, type WarehouseFolder, type WarehouseEquipment, type WarehouseLine, type WarehouseSnapshot, type WarehouseProject } from './planning-tv-warehouse';

const base='https://api.rentman.net';
async function list<T>(endpoint:string,query:Record<string,string>,signal:AbortSignal):Promise<T[]>{
 const token=process.env.RENTMAN_API_TOKEN;if(!token)throw new Error('Rentman ontbreekt.');
 let next:string|null=endpoint+'?'+new URLSearchParams({limit:'150',...query});
 const seen=new Set<string>(),result:T[]=[];
 while(next){
  const url:URL=new URL(next,base);
  if(url.origin!==base||url.pathname!==endpoint||seen.has(url.href)||seen.size>=100)throw new Error('Ongeldige Rentman-paginering.');
  seen.add(url.href);
  const response=await fetch(url,{headers:{Authorization:'Bearer '+token,Accept:'application/json'},cache:'no-store',redirect:'error',signal});
  if(!response.ok)throw new Error('Rentman HTTP '+response.status);
  const data=await response.json();
  if(!Array.isArray(data.data)||(data.itemCount!==undefined&&data.itemCount!==data.data.length))throw new Error('Onvolledige Rentman-gegevens.');
  result.push(...data.data);
  if(data.next_page_url!=null&&typeof data.next_page_url!=='string')throw new Error('Onvolledige Rentman-paginering.');
  next=data.next_page_url??null;
 }
 return result;
}
const folders=unstable_cache(()=>list<WarehouseFolder>('/folders',{fields:'id,name,parent,order',itemtype:'equipment',limit:'1500'},AbortSignal.timeout(20000)),['warehouse-tv-folders-v2'],{revalidate:300});

export async function getWarehouseIndex(date:string):Promise<WarehouseSnapshot>{
 const agenda=await getTvAgendaSnapshot();
 return {date,fetchedAt:agenda.fetchedAt,projects:warehouseProjects(agenda,date).map(p=>({id:p.id,number:p.number,name:p.name,start:p.start,vehicles:[],departure:null,items:[],hasMaterials:false,issue:'Materialen worden geladen…',vehicleIssue:true}))};
}

type ExpandedLine=Omit<WarehouseLine,'equipment'>&{equipment:WarehouseEquipment|string|null};
export async function materialDetails(id:number){
 const [rows,folderList]=await Promise.all([
  list<ExpandedLine>('/projects/'+id+'/projectequipment',{fields:'id,name,equipment,parent,quantity_total,is_option,equipment_status_quantities',expand:'equipment',limit:'150'},AbortSignal.timeout(25000)),
  folders()
 ]);
 const equipment=new Map<number,WarehouseEquipment>();
 const lines=rows.map(row=>{
  if(row.equipment&&typeof row.equipment==='object'){
   const item=row.equipment;equipment.set(item.id,item);return {...row,equipment:'/equipment/'+item.id};
  }
  return {...row,equipment:row.equipment};
 });
 return remainingItems(lines,[...equipment.values()],folderList);
}
const getMaterials=unstable_cache(materialDetails,['warehouse-tv-project-materials-v2'],{revalidate:30});
const getVehicles=unstable_cache(async(id:number,date:string)=>{
 const rows=await list<RentmanPlanningProjectVehicle>('/projects/'+id+'/projectvehicles',{fields:'id,function,vehicle,transport',expand:'function,vehicle'},AbortSignal.timeout(20000));
 const start=amsterdamDayStart(date),end=amsterdamDayStart(addCalendarDays(date,7));
 return rows.flatMap(b=>{
  const name=b.vehicle?.name||b.vehicle?.displayname;
  if(!name||/eigen\s*vervoer/i.test(name))return [];
  const timing=vehicleTiming(b);
  if(!timing||timing.start>=end||timing.end<=start)return [];
  return [{name,start:timing.start}];
 }).sort((a,b)=>a.start-b.start);
},['warehouse-tv-project-vehicles-v2'],{revalidate:30});

export async function getWarehouseProject(date:string,id:number):Promise<WarehouseProject|null>{
 const index=await getWarehouseIndex(date);
 const project=index.projects.find(p=>p.id===id);if(!project)return null;
 const [materials,vehicles]=await Promise.allSettled([getMaterials(id),getVehicles(id,date)]);
 if(materials.status==='rejected')console.warn('Warehouse project material load failed',id,materials.reason instanceof Error?materials.reason.message:'unknown');
 if(vehicles.status==='rejected')console.warn('Warehouse project vehicle load failed',id,vehicles.reason instanceof Error?vehicles.reason.message:'unknown');
 const linked=vehicles.status==='fulfilled'?vehicles.value:[];
 return {...project,...(materials.status==='fulfilled'?materials.value:{}),issue:materials.status==='fulfilled'?null:'Materialen niet volledig opgehaald',vehicles:[...new Set(linked.map(x=>x.name))],departure:linked.length?new Date(linked[0].start).toISOString():null,vehicleIssue:vehicles.status==='rejected'};
}
