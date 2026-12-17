import { addCalendarDays, amsterdamDateKey, amsterdamDayStart, usageTimestamp } from './planning-tv';

export type TvPhase = 'warehouse' | 'today' | 'tomorrow' | 'agenda';
export const DAY_PHASE_MS = { today: 60_000, tomorrow: 30_000 } as const;
export function nextTvPhase(phase: TvPhase): TvPhase {
  return phase === 'warehouse' ? 'today' : phase === 'today' ? 'tomorrow' : phase === 'tomorrow' ? 'agenda' : 'warehouse';
}
export function agendaRoundFinished(index: number, count: number) {
  return count === 0 || index >= count - 1;
}
export type TvDaySegment = { start: number; end: number; kind: 'work' | 'travel' | 'vehicle' };
export type TvDayBooking = {
  id: string; projectId: number | null; label: string; role: string;
  start: number; end: number; segments: TvDaySegment[];
};
export type TvDayRow = { id: number; name: string; role: string; bookings: TvDayBooking[] };
export type TvDaySnapshot = { fetchedAt: string; date: string; people: TvDayRow[]; vehicles: TvDayRow[]; warnings: string[] };
export type TvFunctionTiming = {
  planperiod_start?: string | null; planperiod_end?: string | null;
  usageperiod_start?: string | null; usageperiod_end?: string | null;
  travel_time_before?: number | null; travel_time_after?: number | null;
};
type Timing = { start: number; end: number; segments: TvDaySegment[] };

export function functionInterval(fn: TvFunctionTiming | null | undefined) {
  const start = usageTimestamp(fn?.planperiod_start ?? fn?.usageperiod_start);
  const end = usageTimestamp(fn?.planperiod_end ?? fn?.usageperiod_end);
  return start !== null && end !== null && end > start ? { start, end } : null;
}

function transportDirection(value: string | null | undefined) {
  const t = (value ?? '').trim().toLowerCase().replace(/\s+/g, '_');
  return { outbound: t === 'round_trip' || t === 'only_way_there', inbound: t === 'round_trip' || t === 'only_way_back', known: ['round_trip', 'only_way_there', 'only_way_back', 'no_transport'].includes(t) };
}

function timing(start: number, end: number, workStart: number, workEnd: number, kind: 'work' | 'vehicle'): Timing {
  const segments: TvDaySegment[] = [];
  if (workStart > start) segments.push({ start, end: workStart, kind: 'travel' });
  if (workEnd > workStart) segments.push({ start: workStart, end: workEnd, kind });
  if (end > workEnd) segments.push({ start: workEnd, end, kind: 'travel' });
  return { start, end, segments };
}

export function personnelTiming(item: { planperiod_start?: string | null; planperiod_end?: string | null; transport?: string | null; function?: TvFunctionTiming | null }): Timing | null {
  const start = usageTimestamp(item.planperiod_start);
  const end = usageTimestamp(item.planperiod_end);
  if (start === null || end === null || end <= start) return null;
  const fn = functionInterval(item.function);
  const dir = transportDirection(item.transport);
  if (!fn || !dir.known) return timing(start, end, start, end, 'work');
  const workStart = dir.outbound ? Math.max(start, Math.min(end, fn.start)) : start;
  const workEnd = dir.inbound ? Math.min(end, Math.max(start, fn.end)) : end;
  if (workEnd < workStart) return timing(start, end, start, end, 'work');
  return timing(start, end, workStart, workEnd, 'work');
}

/** Use recorded vehicle transport; if no transport is specified, use only
 * matching crew intervals for the exact same function window/subproject. */
export function vehicleTiming(item: { transport?: string | null; function?: TvFunctionTiming | null }, matchingCrew: Timing[] = []): Timing | null {
  const fn = functionInterval(item.function);
  if (!fn) return null;
  const dir = transportDirection(item.transport);
  const seconds = (value: number | null | undefined) => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value * 1000 : 0;
  let start = fn.start - (dir.outbound ? seconds(item.function?.travel_time_before) : 0);
  let end = fn.end + (dir.inbound ? seconds(item.function?.travel_time_after) : 0);
  if (!dir.outbound && !dir.inbound) {
    for (const crew of matchingCrew) {
      if (crew.segments.some(seg => seg.kind === 'travel' && seg.end === fn.start)) start = Math.min(start, crew.start);
      if (crew.segments.some(seg => seg.kind === 'travel' && seg.start === fn.end)) end = Math.max(end, crew.end);
    }
  }
  return timing(start, end, fn.start, fn.end, 'vehicle');
}

function bookingsForDay(bookings: TvDayBooking[], date: string) {
  const start = amsterdamDayStart(date), end = amsterdamDayStart(addCalendarDays(date, 1));
  return bookings.filter(b => b.start < end && b.end > start).map(b => {
    // Include the full overnight shift on its starting day. Carryover from
    // yesterday is clipped to the current day; never pull in tomorrow's shifts.
    const from = Math.max(start, b.start);
    const to = b.start < start ? Math.min(end, b.end) : b.end;
    return { ...b, start: from, end: to, segments: b.segments.flatMap(seg => {
      const a = Math.max(from, seg.start), z = Math.min(to, seg.end);
      return z > a ? [{ ...seg, start: a, end: z }] : [];
    }) };
  }).sort((a,b) => a.start-b.start || a.end-b.end || a.id.localeCompare(b.id));
}

export function dayTimeline(snapshot: TvDaySnapshot | null, date: string) {
  const midnight = amsterdamDayStart(date);
  const nextMidnight = amsterdamDayStart(addCalendarDays(date, 1));
  const people = (snapshot?.people ?? []).map(row => {
    const bookings = bookingsForDay(row.bookings, date);
    const roles = [...new Set(bookings.map(b => b.role))];
    return { ...row, role: roles.join(' / ') || row.role, bookings };
  }).filter(row => row.bookings.length).sort((a,b) => {
    const rank = (role: string) => /logistiek|magazijn|transport|opbouw|afbouw/i.test(role) ? 0 : /bartender|cocktail/i.test(role) ? 2 : 1;
    return rank(a.role)-rank(b.role) || a.role.localeCompare(b.role,'nl') || a.name.localeCompare(b.name,'nl');
  });
  const vehicles = (snapshot?.vehicles ?? []).map(row => ({ ...row, bookings: bookingsForDay(row.bookings,date) }));
  const allBookings = [...people, ...vehicles].flatMap(row => row.bookings);
  const h = 3600_000;
  // Default 08:00 to midnight, extend to earlier or overnight bookings.
  // Local calendar midnight is used even on DST transition days.
  const eight = Math.min(midnight + 8*h, nextMidnight);
  const start = Math.max(midnight, Math.min(eight, ...allBookings.map(b => midnight + Math.floor((b.start-midnight)/h)*h)));
  const end = Math.max(nextMidnight, ...allBookings.map(b => midnight + Math.ceil((b.end-midnight)/h)*h));
  const projectCount = new Set(allBookings.flatMap(b => b.projectId === null ? [] : [b.projectId])).size;
  return { people, vehicles, start, end, projectCount, bookedVehicles: vehicles.filter(row => row.bookings.length).length, date };
}

export function bookingLanes(bookings: TvDayBooking[]) {
  const ends: number[] = [];
  const items = [...bookings].sort((a,b)=>a.start-b.start || a.end-b.end).map(booking => {
    let lane = ends.findIndex(end=>end<=booking.start);
    if(lane===-1) lane=ends.length;
    ends[lane]=booking.end;
    return { booking, lane };
  });
  return { items, count: Math.max(1,ends.length) };
}

export function snapshotCoversDay(snapshot: TvDaySnapshot | null, date: string) {
  return !!snapshot && (snapshot.date === date || addCalendarDays(snapshot.date,1) === date);
}

export function todayKey(now = new Date()) { return amsterdamDateKey(now); }
