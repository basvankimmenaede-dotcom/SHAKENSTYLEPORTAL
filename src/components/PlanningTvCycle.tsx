
'use client';
import { useCallback, useState } from 'react';
import { type TvAgendaSnapshot } from '@/lib/planning-tv';
import { type TvPhase, nextTvPhase } from '@/lib/planning-tv-day';
import { type TvCursor } from '@/lib/planning-tv-display';
import { type WarehouseSnapshot } from '@/lib/planning-tv-warehouse';
import PlanningTvDashboard from './PlanningTvDashboard';
import PlanningTvDayDashboard from './PlanningTvDayDashboard';
import PlanningTvWarehouseDashboard from './PlanningTvWarehouseDashboard';

export default function PlanningTvCycle({initialSnapshot,initialError=null}:{initialSnapshot:TvAgendaSnapshot|null;initialError?:string|null}){
 const [phase,setPhase]=useState<TvPhase>('warehouse');
 const [warehouse,setWarehouse]=useState<WarehouseSnapshot|null>(null);
 const [agendaCursor,setAgendaCursor]=useState<TvCursor|null>(null);
 const advance=useCallback(()=>setPhase(value=>nextTvPhase(value)),[]);
 const finishAgenda=useCallback((cursor:TvCursor|null)=>{setAgendaCursor(cursor);advance();},[advance]);
 if(phase==='warehouse')return <PlanningTvWarehouseDashboard initialSnapshot={warehouse} onSnapshot={setWarehouse} onNext={advance}/>;
 if(phase==='agenda')return <PlanningTvDashboard initialSnapshot={initialSnapshot} initialError={initialError} initialCursor={agendaCursor} onRoundComplete={finishAgenda}/>;
 return <PlanningTvDayDashboard key={phase} phase={phase} onNext={advance}/>;
}
