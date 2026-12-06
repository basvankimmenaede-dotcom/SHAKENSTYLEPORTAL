import Link from 'next/link';
import { requirePlanningUser } from '@/lib/auth';
import PersonnelCopyButton from '@/components/PersonnelCopyButton';
import styles from './page.module.css';
import {
  getPlanningPersonnelAssignments,
  getPlanningPersonnelProject,
  getPlanningPersonnelSubproject,
  type RentmanPersonnelAssignment,
  type RentmanPersonnelMember,
} from '@/lib/rentman';

type SearchParams = Record<string, string | string[] | undefined>;
const dayFormatter = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit' });
const timeFormatter = new Intl.DateTimeFormat('nl-NL', { timeZone: 'Europe/Amsterdam', hour: '2-digit', minute: '2-digit' });
const labelFormatter = new Intl.DateTimeFormat('nl-NL', { timeZone: 'Europe/Amsterdam', weekday: 'short', day: 'numeric', month: 'short' });

function dayKey(date: Date) {
  const values = Object.fromEntries(dayFormatter.formatToParts(date).map((part) => [part.type, part.value]));
  return [values.year, values.month, values.day].join('-');
}
function addDays(key: string, days: number) {
  const date = new Date(key + 'T12:00:00Z');
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
function validDate(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}
function valueOf(value: string | string[] | undefined) {
  return (Array.isArray(value) ? value[0] : value) ?? '';
}
function crewName(member: RentmanPersonnelMember) {
  return member.displayname || [member.firstname, member.middle_name, member.lastname].filter(Boolean).join(' ') || 'Crew #' + member.id;
}
function pathId(path?: string | null) {
  const id = Number(path?.split('/').pop());
  return Number.isInteger(id) && id > 0 ? id : null;
}
function dateValue(value?: string | null) {
  if (!value) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
}
function duration(seconds: number | null) {
  if (seconds === null) return '—';
  const minutes = Math.round(seconds / 60);
  return Math.floor(minutes / 60) + ':' + String(minutes % 60).padStart(2, '0');
}
function timeRange(start: number, end: number) {
  const startDate = new Date(start);
  const endDate = new Date(end);
  return timeFormatter.format(startDate) + ' – ' + timeFormatter.format(endDate) + (dayKey(startDate) !== dayKey(endDate) ? ' (' + dayKey(endDate).slice(8) + '/' + dayKey(endDate).slice(5, 7) + ')' : '');
}
function transportLabel(transport?: string | null) {
  switch (transport) {
    case 'round_trip': return 'Heen en terug';
    case 'only_way_there': return 'Alleen heen';
    case 'only_way_back': return 'Alleen terug';
    case 'no_transport': return 'Geen ingepland vervoer';
    default: return 'Niet gespecificeerd';
  }
}
function shiftTiming(item: RentmanPersonnelAssignment) {
  const start = dateValue(item.planperiod_start);
  const end = dateValue(item.planperiod_end);
  if (start === null || end === null || end < start) return null;
  const elapsed = (end - start) / 1000;
  const total = typeof item.hours_planned === 'number' && item.hours_planned >= 0 && item.hours_planned <= elapsed
    ? item.hours_planned : elapsed;
  const functionStart = dateValue(item.function?.planperiod_start ?? item.function?.usageperiod_start);
  const functionEnd = dateValue(item.function?.planperiod_end ?? item.function?.usageperiod_end);
  const knownTransport = ['round_trip', 'only_way_there', 'only_way_back', 'no_transport'].includes(item.transport ?? '');
  let outbound: number | null = null;
  let inbound: number | null = null;
  let workStart = start;
  let workEnd = end;
  if (knownTransport && functionStart !== null && functionEnd !== null && functionEnd >= functionStart) {
    const hasOutbound = item.transport === 'round_trip' || item.transport === 'only_way_there';
    const hasInbound = item.transport === 'round_trip' || item.transport === 'only_way_back';
    outbound = hasOutbound ? Math.max(0, Math.min(end, functionStart) - start) / 1000 : 0;
    inbound = hasInbound ? Math.max(0, end - Math.max(start, functionEnd)) / 1000 : 0;
    workStart = start + outbound * 1000;
    workEnd = end - inbound * 1000;
    if (workEnd < workStart || outbound + inbound > total) {
      outbound = null;
      inbound = null;
    }
  } else if (item.transport === 'no_transport') {
    outbound = 0;
    inbound = 0;
  }
  const travel = outbound === null || inbound === null ? null : outbound + inbound;
  return { start, end, total, outbound, inbound, travel, work: travel === null ? null : total - travel, workStart, workEnd };
}

async function loadDetails<T>(ids: number[], fetcher: (id: number) => Promise<T | null>) {
  const result = new Map<number, T>();
  let failed = false;
  for (let i = 0; i < ids.length; i += 8) {
    await Promise.all(ids.slice(i, i + 8).map(async (id) => {
      try {
        const value = await fetcher(id);
        if (value) result.set(id, value);
        else failed = true;
      } catch {
        failed = true;
      }
    }));
  }
  return { result, failed };
}


function roleName(item: RentmanPersonnelAssignment) {
  return item.function?.name || item.function?.displayname || 'Onbekende functie';
}
function groupName(item: RentmanPersonnelAssignment) {
  const group = item.function?.group;
  return typeof group === 'object' && group ? group.name || group.displayname || '' : '';
}
function dayLabel(day: string) {
  return labelFormatter.format(new Date(day + 'T12:00:00Z'));
}

export default async function PersonnelPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requirePlanningUser();
  const params = await searchParams;
  const today = dayKey(new Date());
  const start = valueOf(params.start) || today;
  const end = valueOf(params.end) || (validDate(start) ? addDays(start, 6) : today);
  const selectedFunction = valueOf(params.function) || 'all';
  const query = valueOf(params.person).trim().slice(0, 200);
  const normalized = query.toLocaleLowerCase('nl');
  const rangeValid = validDate(start) && validDate(end) && end >= start && Date.parse(end) - Date.parse(start) <= 92 * 86400000;
  let error = '';
  const assignments = rangeValid
    ? await getPlanningPersonnelAssignments(null, start, end).catch(() => {
        error = 'De Rentman-personeelsplanning kon niet worden geladen.';
        return [];
      })
    : [];
  const allRows = assignments.flatMap((item) => {
    const timing = shiftTiming(item);
    const member = item.crewmember;
    if (!timing || !member?.id) return [];
    const day = dayKey(new Date(timing.start));
    if (day < start || day > end) return [];
    return [{ item, member, timing, day, role: roleName(item), projectId: pathId(item.function?.project), subprojectId: pathId(item.function?.subproject) }];
  }).sort((a, b) => a.timing.start - b.timing.start || a.item.id - b.item.id);

  const functions = [...new Set(allRows.map((row) => row.role))].sort((a, b) => a.localeCompare(b, 'nl'));
  if (selectedFunction !== 'all' && !functions.includes(selectedFunction)) functions.push(selectedFunction);
  const rows = allRows.filter((row) =>
    (selectedFunction === 'all' || row.role === selectedFunction)
    && (!normalized || crewName(row.member).toLocaleLowerCase('nl').includes(normalized) || String(row.member.id) === query)
  );
  const projectIds = [...new Set(rows.flatMap((row) => row.projectId === null ? [] : [row.projectId]))];
  const subprojectIds = [...new Set(rows.flatMap((row) => row.subprojectId === null ? [] : [row.subprojectId]))];
  const [projects, subprojects] = await Promise.all([
    loadDetails(projectIds, getPlanningPersonnelProject),
    loadDetails(subprojectIds, getPlanningPersonnelSubproject),
  ]);
  const visible = rows.filter((row) => row.subprojectId === null || subprojects.result.get(row.subprojectId)?.status !== '/statuses/2');
  const people = new Map<number, { member: RentmanPersonnelMember; shifts: typeof visible }>();
  for (const row of visible) {
    const current = people.get(row.member.id);
    if (current) current.shifts.push(row);
    else people.set(row.member.id, { member: row.member, shifts: [row] });
  }
  const groups = [...people.values()].sort((a, b) => crewName(a.member).localeCompare(crewName(b.member), 'nl'));
  const colleaguesByFunction = new Map<number, Map<number, string>>();
  for (const row of allRows) {
    const functionId = row.item.function?.id;
    if (!functionId) continue;
    const colleagues = colleaguesByFunction.get(functionId) ?? new Map<number, string>();
    colleagues.set(row.member.id, crewName(row.member));
    colleaguesByFunction.set(functionId, colleagues);
  }

  function details(row: typeof visible[number]) {
    const project = row.projectId === null ? null : projects.result.get(row.projectId);
    const subproject = row.subprojectId === null ? null : subprojects.result.get(row.subprojectId);
    const location = subproject?.location || project?.location;
    const address = [[location?.visit_street, location?.visit_number].filter(Boolean).join(' '), [location?.visit_postalcode, location?.visit_city].filter(Boolean).join(' ')].filter(Boolean).join(', ');
    const name = project?.name || subproject?.name || 'Project #' + (row.projectId ?? '—');
    const locationName = location?.displayname || location?.name || '';
    const colleagues = [...(colleaguesByFunction.get(row.item.function?.id ?? 0) ?? new Map<number, string>()).entries()]
      .filter(([id]) => id !== row.member.id).map(([, name]) => name).sort((a, b) => a.localeCompare(b, 'nl'));
    return { name, number: project?.number, locationName, city: location?.visit_city || '', address, colleagues, group: groupName(row.item) };
  }

  function hasOverlap(row: typeof visible[number]) {
    return allRows.some((other) => other.member.id === row.member.id && other.item.id !== row.item.id && row.timing.start < other.timing.end && row.timing.end > other.timing.start);
  }

  function whatsappText(member: RentmanPersonnelMember, shifts: typeof visible) {
    const lines = ['*Planning – ' + crewName(member) + '*', start.split('-').reverse().join('-') + ' t/m ' + end.split('-').reverse().join('-')];
    if (selectedFunction !== 'all') lines.push('Functie: ' + selectedFunction);
    let previousDay = '';
    for (const row of shifts) {
      const info = details(row);
      if (row.day !== previousDay) {
        lines.push('', '*' + dayLabel(row.day) + '*');
        previousDay = row.day;
      }
      lines.push('• ' + timeRange(row.timing.start, row.timing.end) + ' – ' + [info.number ? '#' + info.number : '', info.name].filter(Boolean).join(' '));
      lines.push('  ' + [row.role, info.group].filter(Boolean).join(' · '));
      const place = [info.locationName, info.address || info.city].filter(Boolean).join(' – ');
      if (place) lines.push('  ' + place);
      if (row.timing.travel !== null) {
        lines.push('  Werktijd: ' + timeRange(row.timing.workStart, row.timing.workEnd) + ' · reis: ' + duration(row.timing.travel) + (row.timing.travel > 0 ? ' (heen ' + duration(row.timing.outbound) + ', terug ' + duration(row.timing.inbound) + ')' : ''));
      } else {
        lines.push('  Reistijd niet gespecificeerd in de planning.');
      }
    }
    const total = shifts.reduce((sum, row) => sum + row.timing.total, 0);
    lines.push('', '*Totaal ingepland: ' + duration(total) + ' uur*');
    return lines.join('\n');
  }

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div><span className={styles.eyebrow}>Planning</span><h1>Personeelsoverzicht</h1></div>
        <Link href="/planning" className="button secondary">Terug naar planning</Link>
      </header>
      <form className={styles.filters} method="get">
        <label><span>Functie</span>
          <select name="function" defaultValue={selectedFunction}>
            <option value="all">Alle functies</option>
            {functions.map((role) => <option key={role} value={role}>{role}</option>)}
          </select>
        </label>
        <label><span>Medewerker</span><input name="person" defaultValue={query} placeholder="Alle medewerkers" /></label>
        <label><span>Van</span><input type="date" name="start" defaultValue={start} required /></label>
        <label><span>Tot</span><input type="date" name="end" defaultValue={end} required /></label>
        <button type="submit" className="button orange">Toepassen</button>
      </form>
      {error ? <div className="notice">{error}</div> : null}
      {!rangeValid ? <div className="notice">Kies een geldige periode van maximaal 93 kalenderdagen.</div> : null}
      {projects.failed || subprojects.failed ? <div className="notice">Sommige projectdetails zijn niet beschikbaar. Controleer locatie en projectstatus.</div> : null}
      {!error && rangeValid ? (
        <>
          <div className={styles.summary}>{groups.length} medewerkers · {visible.length} diensten · {dayLabel(start)} t/m {dayLabel(end)}</div>
          {groups.length ? (
            <section className={styles.tableCard}>
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead><tr>{['Datum', 'Project / locatie', 'Werktijd', 'Reistijd', 'Totaal'].map((title) => <th key={title} scope="col">{title}</th>)}</tr></thead>
                  {groups.map(({ member, shifts }) => {
                    const days = new Set(shifts.map((row) => row.day)).size;
                    const total = shifts.reduce((sum, row) => sum + row.timing.total, 0);
                    const work = shifts.reduce((sum, row) => sum + (row.timing.work ?? 0), 0);
                    const travel = shifts.reduce((sum, row) => sum + (row.timing.travel ?? 0), 0);
                    const unknown = shifts.some((row) => row.timing.travel === null);
                    return (
                      <tbody key={member.id}>
                        <tr className={styles.personRow}>
                          <td colSpan={5}>
                            <div className={styles.personHeader}>
                              <div><strong className={styles.personName}>{crewName(member)}</strong><span className={styles.personMeta}>{days} {days === 1 ? 'dag' : 'dagen'} · {shifts.length} {shifts.length === 1 ? 'klus' : 'klussen'}{unknown ? '' : ' · werk ' + duration(work) + ' · reis ' + duration(travel)}</span></div>
                              <div className={styles.personActions}><strong className={styles.personTotal}>{duration(total)} uur</strong><PersonnelCopyButton key={whatsappText(member, shifts)} text={whatsappText(member, shifts)} /></div>
                            </div>
                          </td>
                        </tr>
                        {shifts.map((row) => {
                          const info = details(row);
                          return (
                            <tr key={row.item.id}>
                              <td className={styles.date}>{dayLabel(row.day)}</td>
                              <td>
                                <span className={styles.projectTitle}>{info.name}</span>
                                <small className={styles.muted}>{[info.number ? '#' + info.number : '', row.role, info.group, info.locationName, info.city].filter(Boolean).join(' · ')}</small>
                                <details className={styles.details}>
                                  <summary>Details</summary>
                                  <p>Planning incl. reis: {timeRange(row.timing.start, row.timing.end)}</p>
                                  {info.address ? <p>{info.address}</p> : null}
                                  <p>{transportLabel(row.item.transport)}{row.timing.travel !== null ? ' · heen ' + duration(row.timing.outbound) + ' · terug ' + duration(row.timing.inbound) : ''}</p>
                                  {info.colleagues.length ? <p>Collega&apos;s op dezelfde functie: {info.colleagues.join(', ')}</p> : null}
                                </details>
                                {hasOverlap(row) ? <span className={styles.overlap}>Overlap met andere geplande dienst</span> : null}
                              </td>
                              <td className={styles.time}>{row.timing.work === null ? '—' : timeRange(row.timing.workStart, row.timing.workEnd)}</td>
                              <td className={styles.time}>{duration(row.timing.travel)}</td>
                              <td className={styles.amount}>{duration(row.timing.total)}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    );
                  })}
                </table>
              </div>
            </section>
          ) : <div className={styles.empty}>Geen geplande medewerkers in deze selectie.</div>}
          <p className={styles.note}>Rentman · Geplande uren (incl. ingeplande reistijd), geen uitbetaalde uren. Nachtdiensten tellen bij de startdatum; overlappende boekingen worden opgeteld. Kopiëren gebruikt alleen de zichtbare diensten.</p>
        </>
      ) : null}
    </main>
  );
}
