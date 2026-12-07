'use client';
import { useCallback, useState } from 'react';
import { type TvAgendaSnapshot } from '@/lib/planning-tv';
import { type TvPhase, nextTvPhase } from '@/lib/planning-tv-day';
import PlanningTvDashboard from './PlanningTvDashboard';
import PlanningTvDayDashboard from './PlanningTvDayDashboard';

export default function PlanningTvCycle({initialSnapshot,initialError=null}:{initialSnapshot:TvAgendaSnapshot|null;initialError?:string|null}){
  const [phase,setPhase]=useState<TvPhase>('today');
  const advance=useCallback(()=>setPhase(value=>nextTvPhase(value)),[]);
  if(phase==='agenda') return <PlanningTvDashboard initialSnapshot={initialSnapshot} initialError={initialError} onRoundComplete={advance}/>;
  return <PlanningTvDayDashboard key={phase} phase={phase} onNext={advance}/>;
}
