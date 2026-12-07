import type { Metadata } from 'next';
import { requirePlanningUser } from '@/lib/auth';
import { getTvAgendaSnapshot } from '@/lib/rentman-planning-tv';
import PlanningTvCycle from '@/components/PlanningTvCycle';

export const metadata: Metadata = { title: 'TV agenda · SHAKENSTYLE' };
export const dynamic = 'force-dynamic';

export default async function PlanningTvPage() {
  // Layouts and pages can render concurrently. Authorize before loading Rentman.
  await requirePlanningUser();
  try {
    const snapshot = await getTvAgendaSnapshot();
    return <PlanningTvCycle initialSnapshot={snapshot} />;
  } catch {
    return <PlanningTvCycle initialSnapshot={null} initialError="De agenda kan nog niet uit Rentman worden geladen. We proberen het automatisch opnieuw." />;
  }
}
