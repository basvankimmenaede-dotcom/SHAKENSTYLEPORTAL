
import { addCalendarDays, amsterdamDateKey, amsterdamDayStart, usageTimestamp, type TvAgendaSnapshot } from './planning-tv';

export const WAREHOUSE_PAGE_MS = 45_000;
export type WarehouseFolder = { id:number; name:string; parent:string|null; order?:string|number };
export type WarehouseEquipment = { id:number; folder:string|null; is_physical?:string; is_combination?:boolean };
export type WarehouseLine = { id:number; name:string; equipment:string|null; parent:string|null; quantity_total:number|string; is_option:boolean; equipment_status_quantities:string|Record<string,number> };
export type WarehouseItem = { key:string; name:string; quantity:number; path:string[]; order:number[] };
export type WarehouseProject = { id:number; number:string|null; name:string; start:string; vehicles:string[]; vehicleIssue?:boolean; departure:string|null; items:WarehouseItem[]; issue:string|null; hasMaterials:boolean };
export type WarehouseSnapshot = { fetchedAt:string; date:string; projects:WarehouseProject[] };
// Choose urgency only from known remaining materials, never from a loading placeholder.
export function warehouseAttention(project:WarehouseProject,date:string){
 if(project.issue==='Materialen worden geladen…')return 'loading';
 if(project.issue)return 'issue';
 if(!project.items.length)return project.hasMaterials?'ready':'neutral';
 const startDay=amsterdamDateKey(new Date(project.start));
 if(startDay===date)return 'today';
 if(startDay===addCalendarDays(date,1))return 'tomorrow';
 return 'neutral';
}

function idOf(ref:string|null|undefined){const match=ref?.match(/\/(\d+)$/);return match?Number(match[1]):null;}

export function warehouseProjects(snapshot:TvAgendaSnapshot,date:string){
 const start=amsterdamDayStart(date),end=amsterdamDayStart(addCalendarDays(date,7));
 return snapshot.projects.flatMap(p=>{
  // Packing is for new starts in the upcoming calendar window, not projects already underway.
  const periods=p.periods.filter(period=>{const from=usageTimestamp(period.start);return from!==null&&from>=start&&from<end&&(usageTimestamp(period.end)??-Infinity)>from;});
  if(!periods.length)return [];
  return [{...p,periods,start:periods.map(x=>x.start).sort((a,b)=>Date.parse(a)-Date.parse(b))[0]}];
 }).sort((a,b)=>Date.parse(a.start)-Date.parse(b.start)||a.id-b.id);
}
function folderPath(folderId:number|null,folders:Map<number,WarehouseFolder>){
 const path:string[]=[],order:number[]=[],seen=new Set<number>();
 let id=folderId;
 while(id!==null&&!seen.has(id)){
  seen.add(id);const f=folders.get(id);if(!f)break;
  path.unshift(f.name);order.unshift(Number(f.order)||0);id=idOf(f.parent);
 }
 return {path:path.length?path:['Zonder map'],order:order.length?order:[999999]};
}
export function remainingItems(lines:WarehouseLine[],catalog:WarehouseEquipment[],folders:WarehouseFolder[]){
 const equipment=new Map(catalog.map(x=>[x.id,x])),folderMap=new Map(folders.map(x=>[x.id,x])),byId=new Map(lines.map(x=>[x.id,x]));
 const items=new Map<string,WarehouseItem>();let hasMaterials=false;
 for(const line of lines){
  if(line.is_option)continue;
  const eid=idOf(line.equipment);
  if(eid===null)continue; // comment rows
  const meta=equipment.get(eid);
  if(!meta)throw new Error('Materiaal ontbreekt in de Rentman-catalogus.');
  if(meta.is_physical==='Virtual package')continue;
  // Children of an actual physical combination are carried by the container booking.
  let parent=idOf(line.parent),skip=false;const seen=new Set<number>();
  while(parent!==null&&!seen.has(parent)){
   seen.add(parent);const p=byId.get(parent);if(!p)break;
   const pm=equipment.get(idOf(p.equipment)??-1);
   if(p.is_option||(pm?.is_combination&&pm.is_physical==='Physical equipment')){skip=true;break;}
   parent=idOf(p.parent);
  }
  if(skip)continue;
  const qty=Number(line.quantity_total);
  if(!Number.isFinite(qty)||qty<0)throw new Error('Ongeldig materiaalaantal.');
  if(!qty)continue;
  hasMaterials=true;
  const statuses=typeof line.equipment_status_quantities==='string'?JSON.parse(line.equipment_status_quantities):line.equipment_status_quantities;
  if(!statuses||typeof statuses!=='object'||Array.isArray(statuses))throw new Error('Magazijnstatus ontbreekt.');
  for(const [status,n] of Object.entries(statuses))if(!['3','4','5','6'].includes(status)||typeof n!=='number'||!Number.isFinite(n)||n<0)throw new Error('Onbekende magazijnstatus.');
  const remaining=Math.max(0,qty-(statuses['4']||0)-(statuses['5']||0)-(statuses['6']||0));
  if(!remaining)continue;
  // Keep different project-specific labels separate, even when they use the same equipment ID.
  const key=eid+':'+line.name.trim().toLocaleLowerCase('nl');
  const existing=items.get(key);
  if(existing)existing.quantity+=remaining;
  else items.set(key,{key,name:line.name.trim(),quantity:remaining,...folderPath(idOf(meta.folder),folderMap)});
 }
 const compare=(a:WarehouseItem,b:WarehouseItem)=>{
  for(let i=0;i<Math.min(a.path.length,b.path.length);i++){
   const order=a.order[i]-b.order[i]||a.path[i].localeCompare(b.path[i],'nl',{numeric:true});
   if(order)return order;
  }
  return a.path.length-b.path.length||a.name.localeCompare(b.name,'nl',{numeric:true});
 };
 return {items:[...items.values()].sort(compare),hasMaterials};
}
export type WarehouseRow={kind:'folder';name:string;path:string[];depth:number}|{kind:'item';item:WarehouseItem};
type WarehouseWeights={item:number|((item:WarehouseItem)=>number);folder:number|((path:string[])=>number)};
export function materialPages(items:WarehouseItem[],capacity:number,weights:WarehouseWeights={item:1,folder:1}):WarehouseRow[][]{
 const pages:WarehouseRow[][]=[];let rows:WarehouseRow[]=[];let path:string[]=[];let used=0;
 const flush=()=>{if(rows.length)pages.push(rows);rows=[];path=[];used=0;};
 for(const item of items){
  const folderCost=typeof weights.folder==='function'?weights.folder(item.path):weights.folder;
  const itemCost=typeof weights.item==='function'?weights.item(item):weights.item;
  const cap=Math.max(itemCost+folderCost,capacity);
  let common=0;while(common<path.length&&path[common]===item.path[common])common++;
  // Folder breadcrumbs are one row; subfolders retain the hierarchy even on a continuation.
  const heading:WarehouseRow={kind:'folder',name:item.path.join(' / '),path:item.path,depth:Math.max(0,item.path.length-1)};
  const headingNeeded=common!==item.path.length||common!==path.length;
  if(used+itemCost+(headingNeeded?folderCost:0)>cap)flush();
  if(!rows.length||path.join('\u0000')!==item.path.join('\u0000')){rows.push(heading);used+=folderCost;}
  rows.push({kind:'item',item});used+=itemCost;path=item.path;
 }
 flush();return pages.length?pages:[[]];
}
export function warehousePages(projects:WarehouseProject[],capacity:number,weights:WarehouseWeights={item:1,folder:1}){
 const result:{columns:{project:WarehouseProject;rows:WarehouseRow[];part:number;parts:number}[]}[]=[];
 for(let i=0;i<projects.length;i+=4){
  const group=projects.slice(i,i+4).map(project=>({project,pages:materialPages(project.items,capacity,weights)}));
  const parts=Math.max(...group.map(g=>g.pages.length));
  for(let part=0;part<parts;part++)result.push({columns:group.map(g=>{const shown=Math.min(part,g.pages.length-1);return {project:g.project,rows:g.pages[shown],part:shown,parts:g.pages.length};})});
 }
 return result;
}
