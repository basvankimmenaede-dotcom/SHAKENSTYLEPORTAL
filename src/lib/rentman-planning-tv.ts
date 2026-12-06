import 'server-only';
import { unstable_cache } from 'next/cache';
import {
  addCalendarDays,
  usageTimestamp,
  amsterdamDateKey,
  amsterdamDayStart,
  normalizeTvAgendaData,
  type TvAgendaSnapshot,
  type TvSourceProject,
  type TvSourceSubproject,
} from './planning-tv';

const API_BASE = 'https://api.rentman.net';
const PAGE_SIZE = 1500;
const MAX_PAGES = 100;
const SOURCE_TIMEOUT_MS = 25000;

type TvReservationSubproject = TvSourceSubproject & { planperiod_start?: unknown; planperiod_end?: unknown };
type TvShowGroup = { id: number; name: string; usageperiod_start?: unknown; usageperiod_end?: unknown };

type SourceOptions = {
  fetcher?: typeof fetch;
  apiToken?: string;
  now?: () => Date;
  timeoutMs?: number;
};

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function sourceUrl(value: string, endpoint: string): URL {
  const url = new URL(value, API_BASE);
  if (url.origin !== API_BASE || url.pathname !== endpoint || url.username || url.password || url.hash) {
    throw new Error('Rentman gaf een ongeldige vervolgpagina; de agenda is niet bijgewerkt.');
  }
  return url;
}

async function fetchAll<T extends TvSourceProject | TvSourceSubproject | TvShowGroup>(
  endpoint: '/projects' | '/subprojects' | `/subprojects/${number}/projectfunctiongroups`,
  fields: string,
  apiToken: string,
  fetcher: typeof fetch,
  signal: AbortSignal,
): Promise<T[]> {
  const query = new URLSearchParams({ fields, limit: String(PAGE_SIZE), sort: '+id' });
  let next: string | null = `${endpoint}?${query.toString()}`;
  const seenUrls = new Set<string>();
  const items = new Map<number, T>();

  while (next !== null) {
    const url = sourceUrl(next, endpoint);
    if (seenUrls.size >= MAX_PAGES || seenUrls.has(url.href)) {
      throw new Error('Rentman kon niet volledig worden doorlopen; de agenda is niet bijgewerkt.');
    }
    seenUrls.add(url.href);
    const response = await fetcher(url.href, {
      headers: { Authorization: `Bearer ${apiToken}`, Accept: 'application/json' },
      cache: 'no-store',
      redirect: 'error',
      signal,
    });
    if (!response.ok) throw new Error(`Rentman ophalen mislukt (${response.status}); de agenda is niet bijgewerkt.`);
    const payload: unknown = await response.json();
    if (!record(payload) || !Array.isArray(payload.data)) {
      throw new Error('Rentman gaf een onvolledig antwoord; de agenda is niet bijgewerkt.');
    }
    if (payload.itemCount !== undefined && (!Number.isSafeInteger(payload.itemCount) || payload.itemCount !== payload.data.length)) {
      throw new Error('Rentman gaf een onvolledige pagina; de agenda is niet bijgewerkt.');
    }
    for (const item of payload.data) {
      if (!record(item) || !Number.isSafeInteger(item.id) || Number(item.id) <= 0 || typeof item.name !== 'string' || !item.name.trim()) {
        throw new Error('Rentman gaf een ongeldige projectregel; de agenda is niet bijgewerkt.');
      }
      if (endpoint === '/projects' && item.number !== undefined && item.number !== null
        && typeof item.number !== 'string' && typeof item.number !== 'number') {
        throw new Error('Rentman gaf een ongeldig projectnummer; de agenda is niet bijgewerkt.');
      }
      items.set(Number(item.id), item as T);
    }
    if (payload.next_page_url !== undefined && payload.next_page_url !== null && typeof payload.next_page_url !== 'string') {
      throw new Error('Rentman gaf een ongeldige vervolgpagina; de agenda is niet bijgewerkt.');
    }
    next = typeof payload.next_page_url === 'string' && payload.next_page_url.length ? payload.next_page_url : null;
    if (next !== null && payload.data.length === 0) throw new Error('Rentman gaf een lege tussenpagina; de agenda is niet bijgewerkt.');
  }
  return Array.from(items.values());
}

// Replace a broad usage interval only when it exactly matches its reservation
// and Rentman provides one unambiguous, strictly narrower Show usage interval.
async function refineShowUsage(subprojects: TvReservationSubproject[], apiToken: string, fetcher: typeof fetch, signal: AbortSignal) {
  const today = amsterdamDateKey();
  const windowStart = amsterdamDayStart(today);
  const windowEnd = amsterdamDayStart(addCalendarDays(today, 30));
  const candidates = subprojects.filter((subproject) => {
    const start = usageTimestamp(subproject.usageperiod_start);
    const end = usageTimestamp(subproject.usageperiod_end);
    return subproject.in_planning === true && subproject.is_template === false
      && start !== null && end !== null && end > start
      && end >= windowStart && start < windowEnd
      && amsterdamDateKey(new Date(start)) !== amsterdamDateKey(new Date(end))
      && start === usageTimestamp(subproject.planperiod_start)
      && end === usageTimestamp(subproject.planperiod_end);
  });
  const corrected = new Map<number, TvReservationSubproject>();
  for (let index = 0; index < candidates.length; index += 6) {
    await Promise.all(candidates.slice(index, index + 6).map(async (subproject) => {
      const groups = await fetchAll<TvShowGroup>(
        `/subprojects/${subproject.id}/projectfunctiongroups`,
        'id,name,usageperiod_start,usageperiod_end', apiToken, fetcher, signal,
      ).catch(() => null);
      if (!groups) return;
      const shows = groups.filter((group) => /^show\b/i.test(group.name.trim()));
      if (!shows.length) return;
      const start = usageTimestamp(subproject.usageperiod_start)!;
      const end = usageTimestamp(subproject.usageperiod_end)!;
      const ranges = shows.map((group) => ({ group, start: usageTimestamp(group.usageperiod_start), end: usageTimestamp(group.usageperiod_end) }));
      if (ranges.some((range) => range.start === null || range.end === null || range.end <= range.start || range.start < start || range.end > end || (range.start === start && range.end === end))) return;
      const first = ranges[0];
      if (!ranges.every((range) => range.start === first.start && range.end === first.end)) return;
      corrected.set(subproject.id, {
        ...subproject,
        usageperiod_start: first.group.usageperiod_start,
        usageperiod_end: first.group.usageperiod_end,
      });
    }));
  }
  return subprojects.map((subproject) => corrected.get(subproject.id) ?? subproject);
}

/** One complete source refresh; timestamp is assigned only after every page succeeds. */
export async function loadRentmanTvSnapshot(options: SourceOptions = {}): Promise<TvAgendaSnapshot> {
  const apiToken = options.apiToken ?? process.env.RENTMAN_API_TOKEN;
  if (!apiToken) throw new Error('De Rentman-koppeling is niet ingesteld.');
  const fetcher = options.fetcher ?? fetch;
  const now = options.now ?? (() => new Date());
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? SOURCE_TIMEOUT_MS);
  try {
    const [projects, subprojects] = await Promise.all([
      fetchAll<TvSourceProject>('/projects', 'id,number,name,usageperiod_start,usageperiod_end', apiToken, fetcher, controller.signal),
      fetchAll<TvReservationSubproject>('/subprojects', 'id,name,project,status,in_planning,is_template,usageperiod_start,usageperiod_end,planperiod_start,planperiod_end', apiToken, fetcher, controller.signal),
    ]);
    const refined = await refineShowUsage(subprojects, apiToken, fetcher, controller.signal);
    if (controller.signal.aborted) throw new Error('Rentman reageert niet op tijd.');
    const completedAt = now();
    const normalized = normalizeTvAgendaData(projects, refined, amsterdamDayStart(amsterdamDateKey(completedAt)));
    return { fetchedAt: completedAt.toISOString(), ...normalized };
  } catch (error) {
    if (controller.signal.aborted) throw new Error('Rentman reageert niet op tijd; de laatste complete agenda blijft zichtbaar.');
    throw error;
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

// Cache only the complete tenant-wide source snapshot, never authentication.
// An unsuccessful refresh cannot replace the last successful timestamp/data.
export const getTvAgendaSnapshot = unstable_cache(
  () => loadRentmanTvSnapshot(),
  ['planning-tv-usage-snapshot-v4-show-periods'],
  { revalidate: 30 },
);
