import Link from 'next/link';
import { requirePlanningUser } from '@/lib/auth';
import {
  getPlanningPersonnelMembers,
  getPlanningPersonnelAssignments,
  getPlanningPersonnelProject,
  getPlanningPersonnelSubproject,
  type RentmanPersonnelAssignment,
  type RentmanPersonnelMember,
} from '@/lib/rentman';

type SearchParams = Record<string, string | string[] | undefined>;
const dayFormatter = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit' });
const timeFormatter = new Intl.DateTimeFormat('nl-NL', { timeZone: 'Europe/Amsterdam', hour: '2-digit', minute: '2-digit' });
const labelFormatter = new Intl.DateTimeFormat('nl-NL', { timeZone: 'Europe/Amsterdam', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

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
  return Math.floor(minutes / 60) + ' u ' + String(minutes % 60).padStart(2, '0') + ' m';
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

const inputStyle = { padding: '10px 12px', border: '1px solid #d6dbe0', borderRadius: 8, width: '100%', fontSize: 'inherit', color: 'inherit', background: 'transparent' } as const;

export default async function PersonnelPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requirePlanningUser();
  const params = await searchParams;
  const today = dayKey(new Date());
  const start = valueOf(params.start) || today;
  const end = valueOf(params.end) || (validDate(start) ? addDays(start, 29) : today);
  const query = valueOf(params.person).trim().slice(0, 200);
  const rangeValid = validDate(start) && validDate(end) && end >= start && Date.parse(end) - Date.parse(start) <= 92 * 86400000;
  let error = '';
  let members: RentmanPersonnelMember[] = [];
  try {
    members = (await getPlanningPersonnelMembers()).sort((a, b) => crewName(a).localeCompare(crewName(b), 'nl'));
  } catch {
    error = 'De Rentman-medewerkers konden niet worden geladen.';
  }
  const normalized = query.toLocaleLowerCase('nl');
  const matches = query ? members.filter((member) => crewName(member).toLocaleLowerCase('nl').includes(normalized)) : [];
  const exact = members.find((member) => String(member.id) === query || (crewName(member) + ' (#' + member.id + ')').toLocaleLowerCase('nl') === normalized);
  const exactNames = members.filter((member) => crewName(member).toLocaleLowerCase('nl') === normalized);
  const person = exact ?? (exactNames.length === 1 ? exactNames[0] : matches.length === 1 ? matches[0] : null);
  const personLabel = person ? crewName(person) + ' (#' + person.id + ')' : query;

  const assignments = person && rangeValid && !error
    ? await getPlanningPersonnelAssignments(person.id, start, end).catch(() => {
        error = 'De personeelsplanning kon niet worden geladen. Probeer het opnieuw.';
        return [];
      })
    : [];
  const rows = assignments.flatMap((item) => {
    const timing = shiftTiming(item);
    if (!timing) return [];
    const day = dayKey(new Date(timing.start));
    if (day < start || day > end) return [];
    return [{ item, timing, day, projectId: pathId(item.function?.project), subprojectId: pathId(item.function?.subproject) }];
  }).sort((a, b) => a.timing.start - b.timing.start || a.item.id - b.item.id);

  const projectIds = [...new Set(rows.flatMap((row) => row.projectId === null ? [] : [row.projectId]))];
  const subprojectIds = [...new Set(rows.flatMap((row) => row.subprojectId === null ? [] : [row.subprojectId]))];
  const [projects, subprojects] = await Promise.all([
    loadDetails(projectIds, getPlanningPersonnelProject),
    loadDetails(subprojectIds, getPlanningPersonnelSubproject),
  ]);
  const visible = rows.filter((row) => row.subprojectId === null || subprojects.result.get(row.subprojectId)?.status !== '/statuses/2');
  const days = new Map<string, typeof visible>();
  for (const row of visible) days.set(row.day, [...(days.get(row.day) ?? []), row]);
  const unknownTravel = visible.filter((row) => row.timing.travel === null).length;
  const workSeconds = visible.reduce((sum, row) => sum + (row.timing.work ?? 0), 0);
  const travelSeconds = visible.reduce((sum, row) => sum + (row.timing.travel ?? 0), 0);
  const totalSeconds = visible.reduce((sum, row) => sum + row.timing.total, 0);
  const hasOverlap = (row: typeof visible[number]) => visible.some((other) => other.item.id !== row.item.id && row.timing.start < other.timing.end && row.timing.end > other.timing.start);

  return (
    <main className="container planningPage planningCompactPage">
      <section className="planningCompactHeader">
        <div><div className="eyebrowLink">Interne planning / Rentman</div><h1>Personeelsoverzicht</h1></div>
        <div className="planningCompactActions"><Link href="/planning" className="button secondary">Terug naar planning</Link></div>
      </section>
      <section className="planningOpsCard" style={{ marginBottom: 16, padding: 18 }}>
        <form method="get" style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'end' }}>
          <label style={{ flex: '2 1 250px' }}>
            <strong>Medewerker</strong>
            <input style={inputStyle} name="person" list="personnel-names" defaultValue={personLabel} placeholder="Zoek op naam" autoComplete="off" required />
            <datalist id="personnel-names">
              {members.map((member) => <option key={member.id} value={crewName(member) + ' (#' + member.id + ')'} label={member.active === false ? 'Inactief' : undefined} />)}
            </datalist>
          </label>
          <label style={{ flex: '1 1 145px' }}><strong>Van</strong><input style={inputStyle} type="date" name="start" defaultValue={start} required /></label>
          <label style={{ flex: '1 1 145px' }}><strong>Tot en met</strong><input style={inputStyle} type="date" name="end" defaultValue={end} required /></label>
          <button type="submit" className="button">Toon planning</button>
        </form>
        <p style={{ margin: '12px 0 0', fontSize: 13, opacity: .75 }}>Standaard de komende 30 dagen. Kies maximaal 93 kalenderdagen. Nachtdiensten tellen bij de startdatum.</p>
      </section>
      {error ? <div className="notice">{error}</div> : null}
      {!rangeValid ? <div className="notice">Kies een geldige periode van maximaal 93 kalenderdagen.</div> : null}
      {query && !person && !error ? (
        <section className="planningOpsCard" style={{ padding: 18 }}>
          <strong>{matches.length || exactNames.length ? 'Kies de juiste medewerker' : 'Geen medewerker gevonden'}</strong>
          {(matches.length ? matches : exactNames).map((member) => (
            <p key={member.id}><Link href={'/planning/personeel?' + new URLSearchParams({ person: String(member.id), start, end }).toString()}>{crewName(member)}{member.active === false ? ' (inactief)' : ''}</Link></p>
          ))}
        </section>
      ) : null}
      {!query && !error ? <div className="compactEmpty">Zoek een medewerker om de geplande klussen en reistijden te bekijken.</div> : null}
      {person && rangeValid && !error ? (
        <>
          <h2 style={{ margin: '20px 0 10px' }}>{crewName(person)}{person.active === false ? ' · inactief' : ''}</h2>
          <section className="planningMetricStrip" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(145px, 1fr))', marginBottom: 16 }}>
            {[
              ['Ingeplande dagen', String(days.size)],
              ['Klussen / diensten', String(visible.length)],
              ['Werkuren', (unknownTravel ? '≥ ' : '') + duration(workSeconds)],
              ['Reisuren', (unknownTravel ? '≥ ' : '') + duration(travelSeconds)],
              ['Totaal gepland', duration(totalSeconds)],
            ].map(([label, value]) => <div key={label} className="planningMetricCard"><div><small>{label}</small><strong>{value}</strong></div></div>)}
          </section>
          {unknownTravel > 0 ? <div className="notice">Bij {unknownTravel} dienst(en) is de verdeling tussen werk en reizen niet betrouwbaar bekend. De werk- en reisuren tonen alleen de bekende uren.</div> : null}
          {projects.failed || subprojects.failed ? <div className="notice">Niet alle project- of subprojectdetails konden worden opgehaald. Locatie of projectstatus kan ontbreken.</div> : null}
          {visible.length === 0 ? <div className="compactEmpty">Geen ingeplande diensten in deze periode.</div> : null}
          {[...days].map(([day, shifts]) => (
            <section key={day} className="planningOpsCard" style={{ marginBottom: 14, padding: 16 }}>
              <div className="planningOpsHeader">
                <strong style={{ textTransform: 'capitalize' }}>{labelFormatter.format(new Date(day + 'T12:00:00Z'))}</strong>
                <span>{shifts.length} dienst(en) · {duration(shifts.reduce((sum, row) => sum + row.timing.total, 0))}</span>
              </div>
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 720, textAlign: 'left', fontSize: 14 }}>
                  <thead><tr>{['Planning incl. reis', 'Klus / functie', 'Locatie', 'Werktijd', 'Reistijd', 'Totaal'].map((title) => <th key={title} style={{ padding: '10px 8px', borderBottom: '1px solid #d6dbe0', fontSize: 12 }}>{title}</th>)}</tr></thead>
                  <tbody>
                    {shifts.map((row) => {
                      const project = row.projectId === null ? null : projects.result.get(row.projectId);
                      const subproject = row.subprojectId === null ? null : subprojects.result.get(row.subprojectId);
                      const location = subproject?.location || project?.location;
                      const address = [[location?.visit_street, location?.visit_number].filter(Boolean).join(' '), [location?.visit_postalcode, location?.visit_city].filter(Boolean).join(' ')].filter(Boolean).join(', ');
                      const group = row.item.function?.group;
                      const groupName = typeof group === 'object' && group ? group.displayname || group.name : null;
                      const overlap = hasOverlap(row);
                      const cell = { padding: '13px 8px', borderBottom: '1px solid #e6e8eb', verticalAlign: 'top' } as const;
                      return (
                        <tr key={row.item.id}>
                          <td style={cell}><strong>{timeRange(row.timing.start, row.timing.end)}</strong>{overlap ? <div style={{ color: '#b45309', fontSize: 12 }}>Overlap met andere dienst</div> : null}</td>
                          <td style={cell}><strong>{project?.name || subproject?.name || 'Project #' + (row.projectId ?? '—')}</strong><div style={{ fontSize: 12, opacity: .75 }}>{[project?.number ? '#' + project.number : '', groupName, row.item.function?.name || row.item.function?.displayname].filter(Boolean).join(' · ')}</div></td>
                          <td style={cell}><strong>{location?.displayname || location?.name || 'Locatie onbekend'}</strong><div style={{ fontSize: 12 }}>{address}</div></td>
                          <td style={cell}>{row.timing.work === null ? '—' : <><strong>{timeRange(row.timing.workStart, row.timing.workEnd)}</strong><div style={{ fontSize: 12 }}>{duration(row.timing.work)}</div></>}</td>
                          <td style={cell}><strong>{duration(row.timing.travel)}</strong><div style={{ fontSize: 12 }}>{transportLabel(row.item.transport)}</div>{row.timing.travel !== null ? <div style={{ fontSize: 12 }}>Heen {duration(row.timing.outbound)} · terug {duration(row.timing.inbound)}</div> : null}</td>
                          <td style={cell}><strong>{duration(row.timing.total)}</strong></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          ))}
          <p style={{ fontSize: 12, opacity: .75 }}>Bron: Rentman-personeelsboeking. Geplande uren, geen gewerkte of uitbetaalde uren. Reistijd is gebaseerd op het persoonlijke planningsinterval, het functie-interval en de gekozen vervoersrichting. Bij overlappende diensten worden geboekte uren opgeteld, niet ontdubbeld.</p>
        </>
      ) : null}
    </main>
  );
}
