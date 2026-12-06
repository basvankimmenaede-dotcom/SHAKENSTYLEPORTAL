import { createAdminClient } from '@/lib/supabase/admin';
import {
  getPlanningProjects,
  getPlanningProjectFunctionGroupsForProject,
  type RentmanPlanningProject,
} from '@/lib/rentman';
import PlanningAutoRefresh from '@/components/PlanningAutoRefresh';

type ChecklistRow = {
  rentman_project_id: number;
  project_checklist_items?: Array<{ completed: boolean; is_required: boolean }> | null;
};

type TvUsagePeriod = {
  start: string;
  end: string;
  startDate: string;
  endDate: string;
};

function dateKey(value: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Amsterdam',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(value));
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function usagePeriod(start?: string | null, end?: string | null): TvUsagePeriod | null {
  if (!start || !Number.isFinite(Date.parse(start))) return null;
  const validEnd = end && Number.isFinite(Date.parse(end)) && Date.parse(end) >= Date.parse(start)
    ? end
    : start;
  return { start, end: validEnd, startDate: dateKey(start), endDate: dateKey(validEnd) };
}

function overlapsDay(period: TvUsagePeriod, day: string) {
  return period.startDate <= day && period.endDate >= day;
}

function byUsageStart(a: TvUsagePeriod, b: TvUsagePeriod) {
  return Date.parse(a.start) - Date.parse(b.start);
}

async function tvUsagePeriods(project: RentmanPlanningProject, period: TvUsagePeriod) {
  // A multi-day project usage period can mirror the material reservation.
  // Only an explicit, narrower Rentman Show usage period may replace it.
  const mirrorsReservation = period.startDate !== period.endDate
    && Boolean(project.usageperiod_end && project.planperiod_start && project.planperiod_end)
    && Date.parse(period.start) === Date.parse(project.planperiod_start ?? '')
    && Date.parse(period.end) === Date.parse(project.planperiod_end ?? '');
  if (!mirrorsReservation) return [period];

  const groups = await getPlanningProjectFunctionGroupsForProject(project.id).catch(() => []);
  const shows = groups
    .filter((group) => /^show\b/i.test((group.name || group.displayname || '').trim()))
    .map((group) => usagePeriod(group.usageperiod_start, group.usageperiod_end))
    .filter((show): show is TvUsagePeriod => show !== null);
  const contained = shows.every((show) =>
    Date.parse(show.start) >= Date.parse(period.start) && Date.parse(show.end) <= Date.parse(period.end)
  );
  const narrower = shows.every((show) =>
    Date.parse(show.start) > Date.parse(period.start) || Date.parse(show.end) < Date.parse(period.end)
  );
  return shows.length && contained && narrower ? shows.sort(byUsageStart) : [period];
}

function formatTime(value?: string | null) {
  if (!value) return '—';
  return new Intl.DateTimeFormat('nl-NL', {
    timeZone: 'Europe/Amsterdam',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value));
}

function progress(row?: ChecklistRow) {
  const items = row?.project_checklist_items ?? [];
  const required = items.filter((item) => item.is_required);
  const scope = required.length ? required : items;
  if (!scope.length) return null;
  const done = scope.filter((item) => item.completed).length;
  return { done, total: scope.length };
}

function TvProject({ project, period, checklist }: { project: RentmanPlanningProject; period: TvUsagePeriod; checklist?: ChecklistRow }) {
  const check = progress(checklist);

  return (
    <div className="tvProject">
      <div className="tvProjectTime">{formatTime(period.start)}</div>
      <div className="tvProjectMain">
        <strong>{project.name}</strong>
        <span>#{project.number ?? project.id} · {project.location?.displayname || project.location?.name || 'Locatie niet ingevuld'}</span>
      </div>
      <div className={check && check.done === check.total ? 'tvCheck complete' : 'tvCheck'}>
        {check ? `${check.done}/${check.total}` : '—'}
      </div>
    </div>
  );
}

export default async function PlanningTvPage() {
  const admin = createAdminClient();
  const planning = await getPlanningProjects();
  const candidates = planning.allProjects.flatMap((project) => {
    const period = usagePeriod(project.usageperiod_start, project.usageperiod_end);
    return period && (overlapsDay(period, planning.today) || overlapsDay(period, planning.tomorrow))
      ? [{ project, period }]
      : [];
  });
  const projectsWithUsage = await Promise.all(candidates.map(async ({ project, period }) => ({
    project,
    periods: await tvUsagePeriods(project, period),
  })));
  const projectsForDay = (day: string) => projectsWithUsage.flatMap(({ project, periods }) => {
    const period = periods.find((value) => overlapsDay(value, day));
    return period ? [{ project, period }] : [];
  }).sort((a, b) => byUsageStart(a.period, b.period) || a.project.id - b.project.id);

  const todayProjects = projectsForDay(planning.today);
  const tomorrowProjects = projectsForDay(planning.tomorrow);
  const ids = [...new Set([...todayProjects, ...tomorrowProjects].map(({ project }) => project.id))];

  let checklistMap = new Map<number, ChecklistRow>();
  if (ids.length) {
    const { data } = await admin
      .from('project_checklists')
      .select('rentman_project_id,project_checklist_items(completed,is_required)')
      .in('rentman_project_id', ids);
    checklistMap = new Map(((data ?? []) as ChecklistRow[]).map((row) => [Number(row.rentman_project_id), row]));
  }

  return (
    <>
      <PlanningAutoRefresh intervalMs={30000} />
      <main className="planningTv">
      <header className="planningTvHeader">
        <div>
          <span>SHAKENSTYLE</span>
          <h1>Dagplanning</h1>
        </div>
        <div className="planningTvClock">Live uit Rentman</div>
      </header>

      <div className="planningTvColumns">
        <section>
          <div className="planningTvDayTitle"><span>Vandaag</span><strong>{todayProjects.length}</strong></div>
          <div className="planningTvList">
            {todayProjects.length ? todayProjects.map(({ project, period }) => (
              <TvProject key={project.id} project={project} period={period} checklist={checklistMap.get(project.id)} />
            )) : <div className="tvEmpty">Geen projecten</div>}
          </div>
        </section>

        <section>
          <div className="planningTvDayTitle"><span>Morgen</span><strong>{tomorrowProjects.length}</strong></div>
          <div className="planningTvList">
            {tomorrowProjects.length ? tomorrowProjects.map(({ project, period }) => (
              <TvProject key={project.id} project={project} period={period} checklist={checklistMap.get(project.id)} />
            )) : <div className="tvEmpty">Geen projecten</div>}
          </div>
        </section>
      </div>
      </main>
    </>
  );
}
