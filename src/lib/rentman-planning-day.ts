import 'server-only';
import { unstable_cache } from 'next/cache';
import { getPlanningPersonnelAssignments, getPlanningPersonnelProject, getPlanningPersonnelSubproject, getPlanningProjectVehicles, getPlanningVehicles } from './rentman';
import { addCalendarDays, amsterdamDayStart, rentmanReferenceId } from './planning-tv';
import { functionInterval, personnelTiming, vehicleTiming, type TvDayBooking, type TvDayRow, type TvDaySnapshot } from './planning-tv-day';

type Crew = Awaited<ReturnType<typeof getPlanningPersonnelAssignments>>[number];
type Vehicle = Awaited<ReturnType<typeof getPlanningProjectVehicles>>[number];
const ref = (value: unknown, resource: string) => rentmanReferenceId(value, [resource]);

async function details<T>(ids: number[], read: (id:number)=>Promise<T|null>) {
  const result = new Map<number,T>();
  for (let i=0;i<ids.length;i+=6) {
    await Promise.all(ids.slice(i,i+6).map(async id => {
      const value=await read(id);
      if (!value) throw new Error('Rentman-projectgegevens ontbreken.');
      result.set(id,value);
    }));
  }
  return result;
}

function shortName(name: string) {
  const parts=name.split('|').map(p=>p.trim()).filter(Boolean);
  if (parts.length>1 && /^\d{1,2}[.\/-]\d{1,2}/.test(parts[0])) parts.shift();
  const labels=parts.filter(p=>! /^(cocktail\s*catering|catering|verhuur|logistiek|transport|pickup|retour|materiaal|show)$/i.test(p));
  return (labels.length?labels:parts).join(' · ') || name;
}

export async function loadTvDaySnapshot(date: string): Promise<TvDaySnapshot> {
  const from = amsterdamDayStart(date);
  const until = amsterdamDayStart(addCalendarDays(date,2));
  const [crew, bookings, fleet] = await Promise.all([
    getPlanningPersonnelAssignments(null,date,addCalendarDays(date,1)),
    getPlanningProjectVehicles(),
    getPlanningVehicles(),
  ]);
  const warnings = new Set<string>();
  const crewCandidates=crew.flatMap(item=>{
    if (!item.crewmember?.id) return [];
    const timing=personnelTiming(item);
    if (!timing) { warnings.add('Enkele diensten hebben geen geldige persoonlijke tijden.'); return []; }
    if (timing.start>=until || timing.end<=from) return [];
    return [{ item, timing, projectId:ref(item.function?.project,'projects'), subprojectId:ref(item.function?.subproject,'subprojects') }];
  });
  const physical = fleet.filter(vehicle=>! /eigen\s*vervoer/i.test(vehicle.name||vehicle.displayname||''));
  const vehicleIds=new Set(physical.map(vehicle=>vehicle.id));
  const vehicleCandidates=bookings.flatMap(item=>{
    if (!item.vehicle?.id || !vehicleIds.has(item.vehicle.id)) return [];
    const f=functionInterval(item.function);
    if(!f) return [];
    const projectId=ref(item.function?.project,'projects'), subprojectId=ref(item.function?.subproject,'subprojects');
    const matching=crewCandidates.filter(c=>{
      const interval=functionInterval(c.item.function);
      return projectId!==null && subprojectId!==null && c.projectId===projectId && c.subprojectId===subprojectId && interval?.start===f.start && interval?.end===f.end;
    }).map(c=>c.timing);
    const timing=vehicleTiming(item,matching);
    if(!timing || timing.start>=until || timing.end<=from) return [];
    return [{item,timing,projectId,subprojectId}];
  });
  const candidates=[...crewCandidates,...vehicleCandidates];
  const projectIds=[...new Set(candidates.flatMap(c=>c.projectId===null?[]:[c.projectId]))];
  const subprojectIds=[...new Set(candidates.flatMap(c=>c.subprojectId===null?[]:[c.subprojectId]))];
  const [projects,subs]=await Promise.all([
    details(projectIds,getPlanningPersonnelProject),
    details(subprojectIds,getPlanningPersonnelSubproject)
  ]);
  const include=(subprojectId:number|null)=>subprojectId===null || subs.get(subprojectId)?.status!=='/statuses/2';
  function booking(c:{item:Crew|Vehicle;timing:NonNullable<ReturnType<typeof personnelTiming>>;projectId:number|null;subprojectId:number|null}, role:string, kind:string):TvDayBooking {
    const project=c.projectId===null?undefined:projects.get(c.projectId);
    const sub=c.subprojectId===null?undefined:subs.get(c.subprojectId);
    const label=shortName(project?.name||sub?.name||role||'Onbekend project');
    return { id:kind+':'+c.item.id, projectId:c.projectId, label, role, ...c.timing };
  }
  const people=new Map<number,TvDayRow>();
  const seenCrew=new Set<number>();
  for (const c of crewCandidates) {
    if(!include(c.subprojectId)||seenCrew.has(c.item.id)) continue;
    seenCrew.add(c.item.id);
    const member=c.item.crewmember!;
    const role=c.item.function?.name||c.item.function?.displayname||'Overig';
    const name=member.displayname||[member.firstname,member.middle_name,member.lastname].filter(Boolean).join(' ')||'Crew #'+member.id;
    const row=people.get(member.id)??{id:member.id,name,role,bookings:[]};
    row.bookings.push(booking(c,role,'crew'));
    people.set(member.id,row);
  }
  const vehicles=new Map<number,TvDayRow>(physical.map(v=>[v.id,{id:v.id,name:v.name||v.displayname||'Voertuig #'+v.id,role:v.licenseplate||'',bookings:[]}]));
  const seenVehicles=new Set<number>();
  for(const c of vehicleCandidates) {
    if(!include(c.subprojectId)||seenVehicles.has(c.item.id)) continue;
    seenVehicles.add(c.item.id);
    const row=vehicles.get(c.item.vehicle!.id!)!;
    row.bookings.push(booking(c,c.item.function?.name||'Voertuig','vehicle'));
  }
  return {date,fetchedAt:new Date().toISOString(),people:[...people.values()],vehicles:[...vehicles.values()].sort((a,b)=>Number(!/bakwagen/i.test(a.name))-Number(!/bakwagen/i.test(b.name))||a.name.localeCompare(b.name,'nl')),warnings:[...warnings]};
}

export const getTvDaySnapshot=unstable_cache(loadTvDaySnapshot,['tv-day-snapshot-v1'],{revalidate:30});
