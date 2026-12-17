import type { Metadata } from 'next';
import { requirePlanningUser } from '@/lib/auth';
import PlanningTvCycle from '@/components/PlanningTvCycle';

export const metadata: Metadata = { title: 'TV agenda · SHAKENSTYLE' };
export const dynamic = 'force-dynamic';

export default async function PlanningTvPage() {
  // Layouts and pages can render concurrently. Authorize before loading Rentman.
  await requirePlanningUser();
  return <PlanningTvCycle initialSnapshot={null} />;
}
