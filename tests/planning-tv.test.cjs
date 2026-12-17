const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function loadTs(file, mocks = {}) {
  const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(output, {
    module, exports: module.exports,
    require: (name) => name in mocks ? mocks[name] : require(name),
    Date, Intl, Map, Set, URL, URLSearchParams, AbortController, setTimeout, clearTimeout,
    process: { env: {} },
  }, { filename: file });
  return module.exports;
}
const domain = loadTs('src/lib/planning-tv.ts');
const { amsterdamDateKey, amsterdamDayStart, addCalendarDays, usageTimestamp, rentmanReferenceId, normalizeTvAgendaData, buildTvAgendaWindow } = domain;
const source = loadTs('src/lib/rentman-planning-tv.ts', {
  'server-only': {}, './planning-tv': domain, 'next/cache': { unstable_cache: (callback) => callback },
});
const plain = (value) => JSON.parse(JSON.stringify(value));
const parent = (id = 1, extra = {}) => ({ id, number: String(10000 + id), name: `Project ${id}`, ...extra });
const sub = (id = 1, extra = {}) => ({
  id, name: `Subproject ${id}`, project: '/projects/1', status: '/statuses/3', in_planning: true, is_template: false,
  usageperiod_start: '2026-11-20T12:00:00+01:00', usageperiod_end: '2026-11-20T23:00:00+01:00', ...extra,
});
const snapshot = (projects, subprojects) => ({ fetchedAt: '2026-11-20T10:00:00Z', ...normalizeTvAgendaData(projects, subprojects) });

test('30 Amsterdam calendar dates include today and end at today + 29', () => {
  const window = buildTvAgendaWindow(snapshot([], []), '2026-11-20');
  assert.equal(window.days.length, 30);
  assert.equal(window.days[0].date, '2026-11-20');
  assert.equal(window.days[29].date, '2026-12-19');
  assert.equal(amsterdamDateKey(new Date('2026-11-19T23:30:00Z')), '2026-11-20');
  assert.equal(addCalendarDays('2028-02-28', 1), '2028-02-29');
  assert.throws(() => addCalendarDays('2026-02-30', 1), /kalenderdatum/);
});

test('Amsterdam midnight follows both DST transitions, not fixed 24-hour increments', () => {
  assert.equal(amsterdamDayStart('2026-03-30') - amsterdamDayStart('2026-03-29'), 23 * 3600000);
  assert.equal(amsterdamDayStart('2026-10-26') - amsterdamDayStart('2026-10-25'), 25 * 3600000);
  const data = snapshot([parent()], [sub(1, { usageperiod_start: '2026-03-29T23:30:00+02:00', usageperiod_end: '2026-03-30T00:00:00+02:00' })]);
  const window = buildTvAgendaWindow(data, '2026-03-29');
  assert.equal(window.days[0].projectIds.length, 1);
  assert.equal(window.days[1].projectIds.length, 0);
});

test('midnight end is exclusive; midnight start belongs to the new local day', () => {
  const data = snapshot([parent(1), parent(2)], [
    sub(1, { usageperiod_start: '2026-11-19T20:00:00Z', usageperiod_end: '2026-11-19T23:00:00Z' }),
    sub(2, { project: '/projects/2', usageperiod_start: '2026-11-19T23:00:00Z', usageperiod_end: '2026-11-20T01:00:00Z' }),
  ]);
  const window = buildTvAgendaWindow(data, '2026-11-20');
  assert.deepEqual(plain(window.days[0].projectIds), [2]);
  assert.equal(window.total, 1);
});

test('old ongoing job appears today and on its end date; identical subperiods count one parent', () => {
  const longUsage = { usageperiod_start: '2026-05-26T14:00:00+02:00', usageperiod_end: '2026-11-28T23:30:00+01:00' };
  const data = snapshot([parent(1)], [sub(1, longUsage), sub(2, longUsage), sub(2, longUsage)]);
  assert.equal(data.projects[0].periods.length, 1);
  assert.deepEqual(plain(data.projects[0].periods[0].subprojectIds), [1, 2]);
  assert.equal(data.issues.length, 0);
  const window = buildTvAgendaWindow(data, '2026-11-20');
  assert.equal(window.total, 1);
  assert.deepEqual(plain(window.days.filter((day) => day.projectIds.length).map(day => day.date)), ['2026-11-20', '2026-11-28']);
  assert.deepEqual(plain(window.days[0].ongoingProjectIds), [1]);
  assert.deepEqual(plain(window.days[0].startingProjectIds), []);
  assert.deepEqual(plain(window.days[8].endingProjectIds), [1]);
  assert.deepEqual(plain(window.days[8].entries), [{ projectId: 1, periodIndex: 0, kind: 'end' }]);
});

test('window overlap includes both edge crossings and advances after local midnight', () => {
  const data = snapshot([parent(1), parent(2), parent(3)], [
    sub(1, { usageperiod_start: '2026-11-19T12:00:00+01:00', usageperiod_end: '2026-11-20T02:00:00+01:00' }),
    sub(2, { project: '/projects/2', usageperiod_start: '2026-12-19T23:00:00+01:00', usageperiod_end: '2026-12-21T02:00:00+01:00' }),
    sub(3, { project: '/projects/3', usageperiod_start: '2026-12-20T00:00:00+01:00', usageperiod_end: '2026-12-20T02:00:00+01:00' }),
  ]);
  const current = buildTvAgendaWindow(data, '2026-11-20');
  assert.equal(current.total, 2);
  assert.deepEqual(plain(current.days[29].projectIds), [2]);
  assert.equal(current.projects.find((project) => project.id === 2).periods[0].end, '2026-12-21T02:00:00+01:00');
  const next = buildTvAgendaWindow(data, '2026-11-21');
  assert.equal(next.total, 2);
  assert.deepEqual(plain(next.days[29].projectIds), [3]);
  assert.deepEqual(plain(next.days[28].startingProjectIds), [2]);
});

test('overlapping distinct subperiods still count only one job per day', () => {
  const data = snapshot([parent()], [
    sub(1, { usageperiod_end: '2026-11-22T18:00:00+01:00' }),
    sub(2, { usageperiod_start: '2026-11-21T12:00:00+01:00', usageperiod_end: '2026-11-23T18:00:00+01:00' }),
  ]);
  const window = buildTvAgendaWindow(data, '2026-11-20');
  assert.equal(window.total, 1);
  assert.deepEqual(plain(window.days.slice(0, 4).map((day) => day.projectIds.length)), [1, 1, 1, 1]);
  assert.deepEqual(plain(window.days.slice(0, 4).map((day) => day.startingProjectIds.length)), [1, 1, 0, 0]);
  assert.deepEqual(plain(window.days.slice(0, 4).map((day) => day.endingProjectIds.length)), [0, 0, 1, 1]);
  assert.equal(data.projects[0].periods.length, 2);
  assert.equal(data.issues[0].kind, 'ambiguous_usage');
});

test('overnight jobs appear only on their start date, including a 25-hour midnight-to-01:00 job', () => {
  const data = snapshot([parent(1), parent(2)], [
    sub(1, { usageperiod_start: '2026-11-20T20:00:00+01:00', usageperiod_end: '2026-11-21T01:00:00+01:00' }),
    sub(2, { project: '/projects/2', usageperiod_start: '2026-11-20T00:00:00+01:00', usageperiod_end: '2026-11-21T01:00:00+01:00' }),
  ]);
  const window = buildTvAgendaWindow(data, '2026-11-20');
  assert.equal(window.total, 2);
  assert.deepEqual(plain(window.days[0].startingProjectIds), [2, 1]);
  assert.deepEqual(plain(window.days[1].projectIds), []);
  assert.ok(window.days.every(day => day.endingProjectIds.length === 0));
  assert.equal(window.projects[1].periods[0].end, '2026-11-21T01:00:00+01:00');
});

test('long projects have only start and actual end markers, including an end exactly at midnight', () => {
  const data = snapshot([parent(1), parent(2)], [
    sub(1, { usageperiod_start: '2026-11-21T12:00:00+01:00', usageperiod_end: '2026-11-25T10:00:00+01:00' }),
    sub(2, { project: '/projects/2', usageperiod_start: '2026-11-21T12:00:00+01:00', usageperiod_end: '2026-11-23T00:00:00+01:00' }),
  ]);
  const window = buildTvAgendaWindow(data, '2026-11-20');
  assert.equal(window.total, 2);
  assert.deepEqual(plain(window.days[1].startingProjectIds), [1, 2]);
  assert.deepEqual(plain(window.days[2].projectIds), []);
  assert.deepEqual(plain(window.days[3].endingProjectIds), [2]);
  assert.deepEqual(plain(window.days[4].projectIds), []);
  assert.deepEqual(plain(window.days[5].endingProjectIds), [1]);
  assert.equal(window.days.reduce((sum, day) => sum + day.startingProjectIds.length, 0), 2);
});

test('long-project classification uses local calendar dates through both DST changes', () => {
  for (const [today, start, end] of [
    ['2026-03-28', '2026-03-28T12:00:00+01:00', '2026-03-30T00:00:00+02:00'],
    ['2026-10-24', '2026-10-24T12:00:00+02:00', '2026-10-26T00:00:00+01:00'],
  ]) {
    const window = buildTvAgendaWindow(snapshot([parent()], [sub(1, { usageperiod_start: start, usageperiod_end: end })]), today);
    assert.deepEqual(plain(window.days[0].startingProjectIds), [1]);
    assert.deepEqual(plain(window.days[1].projectIds), []);
    assert.deepEqual(plain(window.days[2].endingProjectIds), [1]);
    assert.equal(window.total, 1);
  }
});

test('ongoing markers expire at the actual end while starts and long-project endings remain all day', () => {
  const data = snapshot([parent(1), parent(2), parent(3)], [
    sub(1, { usageperiod_start: '2026-11-19T20:00:00+01:00', usageperiod_end: '2026-11-20T01:00:00+01:00' }),
    sub(2, { project: '/projects/2', usageperiod_start: '2026-11-17T12:00:00+01:00', usageperiod_end: '2026-11-20T10:00:00+01:00' }),
    sub(3, { project: '/projects/3', usageperiod_start: '2026-11-20T00:00:00+01:00', usageperiod_end: '2026-11-20T01:00:00+01:00' }),
  ]);
  const early = buildTvAgendaWindow(data, '2026-11-20', Date.parse('2026-11-20T00:30:00+01:00'));
  assert.equal(early.total, 3);
  assert.deepEqual(plain(early.days[0].ongoingProjectIds), [2, 1]);
  assert.deepEqual(plain(early.days[0].startingProjectIds), [3]);
  assert.deepEqual(plain(early.days[0].endingProjectIds), [2]);
  assert.equal(early.days[0].projectIds.length, 3);
  const atEnd = buildTvAgendaWindow(data, '2026-11-20', Date.parse('2026-11-20T10:00:00+01:00'));
  assert.equal(atEnd.total, 2);
  assert.deepEqual(plain(atEnd.projects.map(project => project.id)), [2, 3]);
  assert.deepEqual(plain(atEnd.days[0].entries), [
    { projectId: 3, periodIndex: 0, kind: 'start' },
    { projectId: 2, periodIndex: 0, kind: 'end' },
  ]);
  assert.deepEqual(plain(atEnd.days[0].ongoingProjectIds), []);
  assert.deepEqual(plain(atEnd.days[0].endingProjectIds), [2]);
  assert.equal(buildTvAgendaWindow(data, '2026-11-21').total, 0);
});

test('multiple subperiods dedupe category and day counts while preserving original period indices', () => {
  const data = snapshot([parent()], [
    sub(1, { usageperiod_start: '2026-11-18T12:00:00+01:00', usageperiod_end: '2026-11-20T01:00:00+01:00' }),
    sub(2, { usageperiod_start: '2026-11-20T12:00:00+01:00', usageperiod_end: '2026-11-23T10:00:00+01:00' }),
    sub(3, { usageperiod_start: '2026-11-20T13:00:00+01:00', usageperiod_end: '2026-11-23T11:00:00+01:00' }),
  ]);
  const window = buildTvAgendaWindow(data, '2026-11-20', Date.parse('2026-11-20T11:00:00+01:00'));
  assert.equal(window.total, 1);
  assert.deepEqual(plain(window.days[0].startingProjectIds), [1]);
  assert.deepEqual(plain(window.days[0].projectIds), [1]);
  assert.deepEqual(plain(window.days[0].entries.map(entry => entry.periodIndex)), [1, 2, 0]);
  assert.deepEqual(plain(window.days[0].endingProjectIds), [1]);
  assert.deepEqual(plain(window.days[0].ongoingProjectIds), []);
  assert.deepEqual(plain(window.days[3].endingProjectIds), [1]);
  assert.deepEqual(plain(window.days[3].entries.map(entry => entry.periodIndex)), [1, 2]);
  assert.deepEqual(plain(window.projects[0].periods), plain(data.projects[0].periods));
});

test('distinct subproject periods preserve gaps and real times, with explicit ambiguity', () => {
  const data = snapshot([parent()], [
    sub(1, { name: 'Eerste moment' }),
    sub(2, { name: 'Tweede moment', usageperiod_start: '2026-11-22T12:00:00+01:00', usageperiod_end: '2026-11-22T23:00:00+01:00' }),
  ]);
  const window = buildTvAgendaWindow(data, '2026-11-20');
  assert.deepEqual(plain(window.days.slice(0, 3).map((day) => day.projectIds.length)), [1, 0, 1]);
  assert.equal(window.total, 1);
  assert.equal(data.projects[0].periods.length, 2);
  assert.equal(data.issues[0].kind, 'ambiguous_usage');
  assert.match(data.issues[0].reason, /Eerste moment; Tweede moment/);
});

test('concepts are included; excluded siblings do not cancel an eligible parent', () => {
  const data = snapshot([parent()], [
    sub(1, { status: '/statuses/2' }), sub(2, { status: '/projectstatuses/3' }),
    sub(3, { status: { id: 8 } }),
    ...[1, 7].map((status) => sub(status + 10, { status: { id: status }, usageperiod_start: '2026-11-22T12:00:00+01:00', usageperiod_end: '2026-11-22T23:00:00+01:00' })),
  ]);
  assert.equal(data.projects.length, 1);
  assert.deepEqual(plain(data.projects[0].periods[0].subprojectIds), [2, 3]);
  assert.equal(data.issues.length, 0);
  assert.equal(rentmanReferenceId('/projectstatuses/1002', ['statuses', 'projectstatuses']), 1002);
  assert.equal(rentmanReferenceId('/contacts/3', ['statuses', 'projectstatuses']), null);
});

test('missing status or planning flag is warned; explicit template/out-of-planning is ignored', () => {
  const data = snapshot([parent()], [
    sub(1, { status: null }), sub(2, { in_planning: undefined }),
    sub(3, { is_template: true }), sub(4, { in_planning: false }),
  ]);
  assert.equal(data.projects.length, 0);
  assert.equal(data.issues.length, 2);
  assert.ok(data.issues.every((issue) => issue.kind === 'unknown_status'));
  assert.equal(snapshot([parent()], [sub(1, { status: '/projectstatuses/9001' })]).projects.length, 1);
});

test('missing or invalid usage never falls back to project or planning dates', () => {
  const dates = { usageperiod_start: '2026-11-20T12:00:00+01:00', usageperiod_end: '2026-11-20T23:00:00+01:00' };
  const data = snapshot([parent(1, dates)], [sub(1, { usageperiod_start: null, usageperiod_end: null, planperiod_start: dates.usageperiod_start, planperiod_end: dates.usageperiod_end })]);
  assert.equal(data.projects.length, 0);
  assert.equal(data.issues[0].kind, 'missing_usage');
  assert.equal(usageTimestamp('2026-02-30T12:00:00+01:00'), null);
  assert.equal(usageTimestamp('2026-11-20T12:00:00'), null);
  assert.equal(usageTimestamp('2026-11-20T24:00:00+01:00'), null);
  assert.equal(snapshot([parent()], [sub(1, { usageperiod_end: '2026-11-20T12:00:00+01:00' })]).projects.length, 0);
});

test('orphan subproject is a visible issue, never a fabricated main job', () => {
  const data = snapshot([], [sub(1)]);
  assert.equal(data.projects.length, 0);
  assert.equal(data.issues[0].kind, 'missing_project');
  assert.equal(data.issues[0].projectId, 1);
});

// Audit-derived snapshot, 20 November 2026: 32 overlapping main jobs.
// IDs and project numbers are anonymized; the audited statuses and usage dates are retained.
const realRows = [
  [1, '9001', 10001, 1001, '2026-05-26T14:00:00+02:00', '2026-11-28T23:30:00+01:00'],
  [2, '9002', 10002, 1, '2026-12-04T07:00:00+01:00', '2026-12-05T23:00:00+01:00'],
  [3, '9003', 10003, 8, '2026-12-11T00:00:00+01:00', '2026-12-12T01:00:00+01:00'],
  [4, '9004', 10004, 8, '2026-11-30T00:00:00+01:00', '2026-12-01T12:30:00+01:00'],
  [5, '9005', 10005, 8, '2026-11-30T00:00:00+01:00', '2026-12-01T12:30:00+01:00'],
  [6, '9006', 10006, 8, '2026-12-10T00:00:00+01:00', '2026-12-11T08:00:00+01:00'],
  [7, '9007', 10007, 3, '2026-11-24T00:00:00+01:00', '2026-11-25T11:30:00+01:00'],
  [8, '9008', 10008, 1001, '2026-11-21T00:00:00+01:00', '2026-11-22T02:30:00+01:00'],
  [9, '9009', 10009, 1, '2026-11-27T00:00:00+01:00', '2026-11-28T08:00:00+01:00'],
  [10, '9010', 10010, 2, '2026-12-16T00:00:00+01:00', '2026-12-16T08:00:00+01:00'],
  [11, '9011', 10011, 8, '2026-12-10T00:00:00+01:00', '2026-12-11T08:00:00+01:00'],
  [12, '9012', 10012, 2, '2026-11-22T00:00:00+01:00', '2026-11-22T08:00:00+01:00'],
  [13, '9013', 10013, 8, '2026-12-17T00:00:00+01:00', '2026-12-18T08:00:00+01:00'],
  [14, '9014', 10014, 3, '2026-11-13T14:00:00+01:00', '2026-11-23T10:30:00+01:00'],
  [15, '9015', 10015, 8, '2026-11-27T00:00:00+01:00', '2026-11-28T08:00:00+01:00'],
  [16, '9016', 10016, 1001, '2026-11-20T12:00:00+01:00', '2026-11-23T10:00:00+01:00'],
  [17, '9017', 10017, 8, '2026-12-10T12:00:00+01:00', '2026-12-10T23:30:00+01:00'],
  [18, '9018', 10018, 1, '2026-11-28T08:00:00+01:00', '2026-11-29T11:45:00+01:00'],
  [19, '9019', 10019, 8, '2026-12-17T12:00:00+01:00', '2026-12-17T23:00:00+01:00'],
  [20, '9020', 10020, 3, '2026-11-26T12:00:00+01:00', '2026-11-26T23:30:00+01:00'],
  [21, '9021', 10021, 3, '2026-12-18T12:00:00+01:00', '2026-12-19T05:00:00+01:00'],
  [22, '9022', 10022, 8, '2026-12-17T12:00:00+01:00', '2026-12-18T10:00:00+01:00'],
  [23, '9023', 10023, 8, '2026-12-11T12:00:00+01:00', '2026-12-11T23:30:00+01:00'],
  [24, '9024', 10024, 8, '2026-12-12T00:00:00+01:00', '2026-12-13T08:00:00+01:00'],
  [25, '9025', 10025, 8, '2026-12-16T12:00:00+01:00', '2026-12-16T23:00:00+01:00'],
  [26, '9026', 10026, 3, '2026-11-27T12:00:00+01:00', '2026-11-27T23:00:00+01:00'],
  [27, '9027', 10027, 8, '2026-12-11T12:00:00+01:00', '2026-12-12T00:30:00+01:00'],
  [28, '9028', 10028, 8, '2026-11-20T00:00:00+01:00', '2026-11-23T08:00:00+01:00'],
  [29, '9029', 10029, 8, '2026-12-10T10:00:00+01:00', '2026-12-11T12:00:00+01:00'],
  [30, '9030', 10030, 8, '2026-12-15T10:00:00+01:00', '2026-12-16T12:00:00+01:00'],
  [31, '9031', 10031, 8, '2026-12-18T10:00:00+01:00', '2026-12-19T12:00:00+01:00'],
  [32, '9032', 10032, 8, '2026-11-27T12:00:00+01:00', '2026-11-28T00:00:00+01:00'],
];
test('anonymized audit snapshot retains 27 jobs with start, end and ongoing counts', () => {
  const data = snapshot(realRows.map(([id, number]) => parent(id, { number })), realRows.map(([id, , subId, status, start, end]) => sub(subId, {
    project: `/projects/${id}`, status: `/statuses/${status}`, usageperiod_start: start, usageperiod_end: end,
  })));
  const window = buildTvAgendaWindow(data, '2026-11-20');
  assert.equal(window.total, 27);
  assert.deepEqual(plain(window.days.map((day) => day.startingProjectIds.length)), [2, 1, 0, 0, 1, 0, 1, 3, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 4, 3, 1, 0, 0, 1, 1, 3, 2, 0]);
  assert.deepEqual(plain(window.days.map((day) => day.endingProjectIds.length)), [0, 0, 0, 3, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(plain(window.days[0].ongoingProjectIds), [1, 14]);
  assert.equal(window.days.slice(1).some(day => day.ongoingProjectIds.length > 0), false);
  assert.deepEqual(plain(window.days.map((day) => day.projectIds.length)), [4, 1, 0, 3, 1, 0, 1, 3, 1, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 4, 3, 1, 0, 0, 1, 1, 3, 2, 0]);
  assert.equal(data.issues.length, 0);
});

const jsonResponse = (payload, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => payload });
test('source normalization retains a long end at today midnight for its actual end-date marker', async () => {
  const sourceSubs = [
    sub(1, { usageperiod_start: '2026-11-17T12:00:00+01:00', usageperiod_end: '2026-11-20T00:00:00+01:00' }),
    sub(2, { project: '/projects/2', usageperiod_start: '2026-11-17T12:00:00+01:00', usageperiod_end: '2026-11-19T23:59:59+01:00' }),
    sub(3, { project: '/projects/3', usageperiod_start: '2026-11-19T20:00:00+01:00', usageperiod_end: '2026-11-20T00:00:00+01:00' }),
  ];
  const result = await source.loadRentmanTvSnapshot({
    apiToken: 'test-token', now: () => new Date('2026-11-20T10:00:00Z'),
    fetcher: async input => jsonResponse({ data: new URL(input).pathname === '/projects' ? [parent(1), parent(2), parent(3)] : sourceSubs }),
  });
  assert.deepEqual(plain(result.projects.map(project => project.id)), [1, 3]);
  const window = buildTvAgendaWindow(result, '2026-11-20', Date.parse(result.fetchedAt));
  assert.equal(window.total, 1);
  assert.deepEqual(plain(window.days[0].entries), [{ projectId: 1, periodIndex: 0, kind: 'end' }]);
  assert.deepEqual(plain(window.days[0].startingProjectIds), []);
  assert.deepEqual(plain(window.days[0].ongoingProjectIds), []);
  assert.deepEqual(plain(window.days[0].endingProjectIds), [1]);
});

test('full pagination publishes one snapshot only after both resource lists complete', async () => {
  const calls = [];
  let clockCalls = 0;
  const result = await source.loadRentmanTvSnapshot({
    apiToken: 'test-token', now: () => { clockCalls += 1; assert.equal(calls.length, 3); return new Date('2026-11-20T10:00:00Z'); },
    fetcher: async (input, options) => {
      const url = new URL(input); calls.push(url.href);
      assert.equal(options.cache, 'no-store'); assert.equal(options.redirect, 'error');
      if (url.pathname === '/subprojects') return jsonResponse({ data: [sub(1), sub(2, { project: '/projects/2' })], itemCount: 2 });
      if (url.searchParams.has('cursor')) return jsonResponse({ data: [parent(2)], next_page_url: null });
      return jsonResponse({ data: [parent(1)], next_page_url: 'https://api.rentman.net/projects?cursor=next' });
    },
  });
  assert.equal(clockCalls, 1);
  assert.equal(result.fetchedAt, '2026-11-20T10:00:00.000Z');
  assert.equal(result.projects.length, 2);
});

test('partial or malformed responses cannot publish a false empty agenda or success timestamp', async () => {
  let clockCalls = 0;
  for (const bad of [{}, { data: {} }, { data: [], itemCount: 1 }, { data: [{ id: 1 }] }, { data: [], next_page_url: 5 }]) {
    await assert.rejects(source.loadRentmanTvSnapshot({ apiToken: 'test-token', now: () => { clockCalls += 1; return new Date(); }, fetcher: async () => jsonResponse(bad) }));
  }
  await assert.rejects(source.loadRentmanTvSnapshot({ apiToken: 'test-token', now: () => { clockCalls += 1; return new Date(); }, fetcher: async (input) => new URL(input).pathname === '/projects' ? jsonResponse({ data: [parent()] }) : jsonResponse({}, 503) }));
  assert.equal(clockCalls, 0);
});

test('pagination cannot forward the Rentman token to another origin or loop forever', async () => {
  const calls = [];
  await assert.rejects(source.loadRentmanTvSnapshot({ apiToken: 'test-token', fetcher: async (input) => {
    calls.push(input);
    return jsonResponse({ data: [parent()], next_page_url: 'https://example.com/projects?cursor=next' });
  } }), /vervolgpagina/);
  assert.ok(calls.every((url) => new URL(url).origin === 'https://api.rentman.net'));
  await assert.rejects(source.loadRentmanTvSnapshot({ apiToken: 'test-token', fetcher: async (input) => jsonResponse({ data: [parent()], next_page_url: input }) }), /doorlopen/);
});

test('a slow source aborts the entire refresh rather than publishing partial data', async () => {
  await assert.rejects(source.loadRentmanTvSnapshot({
    apiToken: 'test-token', timeoutMs: 5,
    fetcher: async (_input, { signal }) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('Aborted')), { once: true })),
  }), /niet op tijd/);
});

function routeFor({ user = { id: 'user-1' }, profile = { role: 'warehouse' }, level = 'view' } = {}) {
  let reads = 0;
  const route = loadTs('src/app/api/planning/tv/route.ts', {
    'next/server': { NextResponse: { json: (body, options = {}) => ({ body, status: options.status ?? 200, headers: options.headers }) } },
    '@/lib/supabase/server': { createClient: async () => ({ auth: { getUser: async () => ({ data: { user }, error: null }) }, from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: profile, error: null }) }) }) }) }) },
    '@/lib/auth': { getUserPermissionLevel: async (_client, _id, key) => { assert.equal(key, 'planning'); return level; }, permissionAtLeast: (value) => ['view', 'manage'].includes(value) },
    '@/lib/rentman-planning-tv': { getTvAgendaSnapshot: async () => { reads += 1; return snapshot([], []); } },
  });
  return { route, reads: () => reads };
}
test('API denies anonymous and unprivileged users before any shared snapshot read', async () => {
  for (const [options, status] of [[{ user: null }, 401], [{ profile: null }, 403], [{ level: 'own' }, 403], [{ level: 'none' }, 403]]) {
    const { route, reads } = routeFor(options);
    assert.equal((await route.GET()).status, status);
    assert.equal(reads(), 0);
  }
});
test('API preserves admin and explicit planning-view access and forbids HTTP caching', async () => {
  for (const options of [{ profile: { role: 'admin' }, level: 'none' }, { profile: { role: 'warehouse' }, level: 'view' }]) {
    const { route, reads } = routeFor(options);
    const response = await route.GET();
    assert.equal(response.status, 200);
    assert.equal(reads(), 1);
    assert.match(response.headers['Cache-Control'], /private, no-store/);
  }
});


test('overdue return status ignores administrative closure and unconfirmed jobs', () => {
  const { hasPendingReturn, getOverdueReturnProjects } = loadTs('src/lib/rentman.ts');
  for (const id of [1, 2, 6, 7, 8, 1002, 1003]) assert.equal(hasPendingReturn(['/statuses/' + id]), false);
  for (const id of [3, 4, 5, 1001]) assert.equal(hasPendingReturn(['/statuses/' + id]), true);
  assert.equal(hasPendingReturn(['/statuses/1002', '/statuses/1003', '/statuses/6']), false);
  assert.equal(hasPendingReturn(['/statuses/1003', '/statuses/5']), true);
  assert.equal(hasPendingReturn([null, undefined]), false);
  const old = '2026-12-01T08:00:00+01:00';
  const candidates = [
    { id: 1, name: 'Administrative closure', usageperiod_end: old, return_pending: false },
    { id: 2, name: 'Outstanding return', usageperiod_end: old, return_pending: true },
    { id: 3, name: 'Future return', usageperiod_end: '2026-12-07T08:00:00+01:00', return_pending: true },
  ];
  assert.deepEqual(plain(getOverdueReturnProjects(candidates, '2026-12-06').projects.map(project => project.id)), [2]);
});


test('TV cycle uses warehouse first, one minute today, 30 seconds tomorrow and agenda', () => {
  const d=loadTs('src/lib/planning-tv-day.ts',{'./planning-tv':domain});
  assert.equal(d.DAY_PHASE_MS.today,60000);
  assert.equal(d.DAY_PHASE_MS.tomorrow,30000);
  assert.equal(d.nextTvPhase('today'),'tomorrow');
  assert.equal(d.nextTvPhase('tomorrow'),'agenda');
  assert.equal(d.nextTvPhase('agenda'),'warehouse');
  assert.equal(d.nextTvPhase('warehouse'),'today');
  assert.equal(d.agendaRoundFinished(0,3),false);
  assert.equal(d.agendaRoundFinished(2,3),true);
  assert.equal(d.agendaRoundFinished(0,0),true);
});
test('TV personnel separates actual personal travel and work intervals',()=>{
  const d=loadTs('src/lib/planning-tv-day.ts',{'./planning-tv':domain});
  const fn={planperiod_start:'2026-12-10T14:00:00+01:00',planperiod_end:'2026-12-10T16:00:00+01:00'};
  const timing=d.personnelTiming({planperiod_start:'2026-12-10T13:41:00+01:00',planperiod_end:'2026-12-10T16:19:00+01:00',transport:'round_trip',function:fn});
  assert.deepEqual(plain(timing.segments.map(s=>s.kind)),['travel','work','travel']);
  assert.equal(timing.segments[0].end-timing.segments[0].start,19*60000);
  assert.equal(timing.segments[2].end-timing.segments[2].start,19*60000);
  const vehicle=d.vehicleTiming({transport:'No transport',function:fn},[timing]);
  assert.equal(vehicle.start,timing.start);
  assert.equal(vehicle.end,timing.end);
  assert.equal(d.vehicleTiming({transport:'No transport',function:fn}).start,Date.parse(fn.planperiod_start));
});
test('TV daily timeline includes overnight shifts and carryover without showing tomorrow shifts early',()=>{
  const d=loadTs('src/lib/planning-tv-day.ts',{'./planning-tv':domain});
  const booking=(id,start,end)=>({id,projectId:1,label:'Job',role:'Bartender',start:Date.parse(start),end:Date.parse(end),segments:[{start:Date.parse(start),end:Date.parse(end),kind:'work'}]});
  const a=booking('a','2026-12-10T18:30:00+01:00','2026-12-11T01:30:00+01:00');
  const b=booking('b','2026-12-11T14:00:00+01:00','2026-12-11T16:00:00+01:00');
  const snapshot={date:'2026-12-10',people:[{id:1,name:'Crew',role:'Bartender',bookings:[a,b]}],vehicles:[{id:18,name:'Iveco',role:'',bookings:[]}],warnings:[],fetchedAt:new Date().toISOString()};
  const today=d.dayTimeline(snapshot,'2026-12-10'),tomorrow=d.dayTimeline(snapshot,'2026-12-11');
  assert.deepEqual(plain(today.people[0].bookings.map(b=>b.id)),['a']);
  assert.equal(today.people[0].bookings[0].end,a.end);
  assert.equal(tomorrow.people[0].bookings[0].start,Date.parse('2026-12-11T00:00:00+01:00'));
  assert.equal(tomorrow.people[0].bookings.length,2);
  assert.equal(today.vehicles.length,1);
  assert.equal(today.bookedVehicles,0);
  assert.equal(d.bookingLanes([a,{...a,id:'overlap'}]).count,2);
});
test('TV day API denies unauthorized accounts before reading crew data',async()=>{
  for(const [user,profile,level,status] of [[null,null,'none',401],[{id:'u'},null,'none',403],[{id:'u'},{role:'warehouse'},'own',403],[{id:'u'},{role:'admin'},'none',200],[{id:'u'},{role:'warehouse'},'view',200]]){
    let reads=0;
    const route=loadTs('src/app/api/planning/tv/day/route.ts',{
      'next/server':{NextResponse:{json:(body,options={})=>({body,status:options.status??200,headers:options.headers})}},
      '@/lib/auth':{getUserPermissionLevel:async()=>level,permissionAtLeast:l=>['view','manage'].includes(l)},
      '@/lib/supabase/server':{createClient:async()=>({auth:{getUser:async()=>({data:{user},error:null})},from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>({data:profile,error:null})})})})})},
      '@/lib/planning-tv':domain,
      '@/lib/rentman-planning-day':{getTvDaySnapshot:async()=>{reads++;return {people:[],vehicles:[]};}}
    });
    const result=await route.GET();assert.equal(result.status,status);assert.equal(reads,status===200?1:0);assert.match(result.headers['Cache-Control'],/private, no-store/);
  }
});

test('warehouse calculates remaining quantities, skips virtual sets and combines identical lines',()=>{
 const w=loadTs('src/lib/planning-tv-warehouse.ts',{'./planning-tv':domain});
 const catalog=[{id:1,folder:'/folders/1',is_physical:'Virtual package',is_combination:true},{id:2,folder:'/folders/2',is_physical:'Physical equipment',is_combination:false}];
 const folders=[{id:1,name:'Drank',parent:null,order:1},{id:2,name:'Gin',parent:'/folders/1',order:2}];
 const row=(id,quantity,status)=>({id,name:'Gin',equipment:'/equipment/2',parent:'/projectequipment/1',quantity_total:quantity,is_option:false,equipment_status_quantities:JSON.stringify(status)});
 const rows=[{id:1,name:'Recept',equipment:'/equipment/1',parent:null,quantity_total:10,is_option:false,equipment_status_quantities:'{}'},row(2,6,{'4':2,'5':1,'3':3}),row(3,3,{'3':3}),row(4,1,{'6':1})];
 const result=w.remainingItems(rows,catalog,folders);
 assert.equal(result.items.length,1);assert.equal(result.items[0].quantity,6);
 assert.deepEqual(plain(result.items[0].path),['Drank','Gin']);
 assert.throws(()=>w.remainingItems([row(2,1,{'99':1})],catalog,folders),/Onbekende/);
});
test('warehouse pages show every open item, repeat folder on continuation and group by four',()=>{
 const w=loadTs('src/lib/planning-tv-warehouse.ts',{'./planning-tv':domain});
 const items=Array.from({length:8},(_,i)=>({key:String(i),name:'Item '+i,quantity:1,path:['Drank'],order:[1]}));
 const projects=Array.from({length:5},(_,i)=>({id:i,items:i===0?items:[]}));
 const pages=w.warehousePages(projects,4);
 assert.ok(pages.every(p=>p.columns.length<=4));
 assert.deepEqual(plain(pages.flatMap(p=>p.columns.filter(c=>c.project.id===0).flatMap(c=>c.rows.filter(r=>r.kind==='item').map(r=>r.item.key)))),items.map(x=>x.key));
 assert.ok(pages.filter(p=>p.columns[0].project.id===0).every(p=>p.columns[0].rows[0].kind==='folder'));
 assert.equal(pages.at(-1).columns[0].project.id,4);
});
test('warehouse uses today plus six Amsterdam calendar dates',()=>{
 const w=loadTs('src/lib/planning-tv-warehouse.ts',{'./planning-tv':domain});
 const p=(id,start,end)=>({id,number:String(id),name:'Project '+id,periods:[{start,end,subprojectIds:[id]}]});
 const projects=[p(1,'2026-12-17T01:00:00+01:00','2026-12-17T02:00:00+01:00'),p(2,'2026-12-23T23:00:00+01:00','2026-12-24T01:00:00+01:00'),p(3,'2026-12-24T00:00:00+01:00','2026-12-24T01:00:00+01:00'),p(4,'2026-10-27T00:00:00+01:00','2027-01-10T01:00:00+01:00'),p(5,'2026-12-16T12:00:00+01:00','2026-12-17T08:00:00+01:00')];
 assert.deepEqual(plain(w.warehouseProjects({projects},'2026-12-17').map(p=>p.id)),[1,2]);
});

test('warehouse API checks planning permission before reading index or project details',async()=>{
 for(const level of ['none','view']){
  let indexReads=0,detailReads=0;
  const route=loadTs('src/app/api/planning/tv/warehouse/route.ts',{
   'next/server':{NextResponse:{json:(body,options={})=>({body,status:options.status??200,headers:options.headers})}},
   '@/lib/auth':{getUserPermissionLevel:async()=>level,permissionAtLeast:l=>['view','manage'].includes(l)},
   '@/lib/supabase/server':{createClient:async()=>({auth:{getUser:async()=>({data:{user:{id:'u'}},error:null})},from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>({data:{role:'warehouse'},error:null})})})})})},
   '@/lib/planning-tv':domain,
   '@/lib/rentman-planning-warehouse':{getWarehouseIndex:async()=>{indexReads++;return {projects:[]};},getWarehouseProject:async(date,id)=>{detailReads++;return {id};}}
  });
  const a=await route.GET({url:'https://example.test/api/planning/tv/warehouse'});
  const b=await route.GET({url:'https://example.test/api/planning/tv/warehouse?project=123'});
  assert.equal(a.status,level==='view'?200:403);assert.equal(b.status,level==='view'?200:403);
  assert.equal(indexReads,level==='view'?1:0);assert.equal(detailReads,level==='view'?1:0);
  assert.match(a.headers['Cache-Control'],/private, no-store/);
 }
});

test('warehouse continues to show shorter open lists alongside a long list',()=>{
 const w=loadTs('src/lib/planning-tv-warehouse.ts',{'./planning-tv':domain});
 const item=i=>({key:String(i),name:'Item '+i,quantity:1,path:['Drank'],order:[1]});
 const pages=w.warehousePages([{id:1,items:Array.from({length:6},(_,i)=>item(i))},{id:2,items:[item(10)]}],4);
 assert.ok(pages.length>1);
 assert.ok(pages.every(page=>page.columns[1].rows.some(row=>row.kind==='item'&&row.item.key==='10')));
 assert.ok(pages.every(page=>page.columns[1].part===0));
});

test('warehouse urgency highlights known open items for today and tomorrow, not loading or completed projects',()=>{
 const w=loadTs('src/lib/planning-tv-warehouse.ts',{'./planning-tv':domain});
 const p={start:'2026-12-17T10:00:00+01:00',items:[{key:'1'}],hasMaterials:true,issue:null};
 assert.equal(w.warehouseAttention(p,'2026-12-17'),'today');
 assert.equal(w.warehouseAttention(p,'2026-12-16'),'tomorrow');
 assert.equal(w.warehouseAttention(p,'2026-12-15'),'neutral');
 assert.equal(w.warehouseAttention({...p,items:[]},'2026-12-17'),'ready');
 assert.equal(w.warehouseAttention({...p,issue:'Materialen worden geladen…'},'2026-12-17'),'loading');
 assert.equal(w.warehouseAttention({...p,issue:'Materialen niet volledig opgehaald'},'2026-12-17'),'issue');
});
test('warehouse folder row retains exact Rentman hierarchy even for names with slashes',()=>{
 const w=loadTs('src/lib/planning-tv-warehouse.ts',{'./planning-tv':domain});
 const path=['SHAKE N STYLE','Fruit / Groentes'];
 const heading=w.materialPages([{key:'1',name:'Citroen',quantity:1,path,order:[1,1]}],3)[0][0];
 assert.deepEqual(plain(heading.path),path);
 assert.equal(heading.name,path.join(' / '));
});

test('warehouse compact pagination accounts for taller folder headers without clipping or losing items',()=>{
 const w=loadTs('src/lib/planning-tv-warehouse.ts',{'./planning-tv':domain});
 const items=Array.from({length:22},(_,i)=>({key:String(i),name:'Item '+i,quantity:1,path:['Map '+Math.floor(i/5)],order:[Math.floor(i/5)]}));
 const rows=w.materialPages(items,13,{item:2,folder:3});
 assert.ok(rows.every(page=>page[0].kind==='folder'&&page.reduce((sum,r)=>sum+(r.kind==='folder'?3:2),0)<=13));
 assert.deepEqual(plain(rows.flatMap(page=>page.filter(r=>r.kind==='item').map(r=>r.item.key))),items.map(i=>i.key));
 assert.ok(rows.every(page=>page.at(-1).kind==='item'));
});

test('warehouse uses shorter measured folder rows and allows taller wrapped headings',()=>{
 const w=loadTs('src/lib/planning-tv-warehouse.ts',{'./planning-tv':domain});
 const items=Array.from({length:16},(_,i)=>({key:String(i),name:'Item '+i,quantity:1,path:[i<8?'Kort':'Lang'],order:[i<8?1:2]}));
 const cost=path=>path[0]==='Kort'?1.25:2;
 const pages=w.materialPages(items,13,{item:2,folder:cost});
 assert.equal(pages[0].filter(row=>row.kind==='item').length,5);
 assert.ok(pages.every(page=>page[0].kind==='folder'&&page.at(-1).kind==='item'&&page.reduce((sum,row)=>sum+(row.kind==='folder'?cost(row.path):2),0)<=13));
 assert.deepEqual(plain(pages.flatMap(page=>page.filter(row=>row.kind==='item').map(row=>row.item.key))),items.map(item=>item.key));
});

test('warehouse dense pages measure short items independently from wrapped items and folders',()=>{
 const w=loadTs('src/lib/planning-tv-warehouse.ts',{'./planning-tv':domain});
 const items=Array.from({length:31},(_,i)=>({key:String(i),name:'Item '+i,quantity:1,path:['Map '+Math.floor(i/7)],order:[Math.floor(i/7)]}));
 const itemCost=item=>Number(item.key)%3===0?2:1.25;
 const folderCost=path=>path[0]==='Map 1'?2:1.25;
 const pages=w.materialPages(items,13,{item:itemCost,folder:folderCost});
 assert.ok(pages.every(page=>page[0].kind==='folder'&&page.at(-1).kind==='item'&&page.reduce((sum,row)=>sum+(row.kind==='folder'?folderCost(row.path):itemCost(row.item)),0)<=13));
 assert.deepEqual(plain(pages.flatMap(page=>page.filter(row=>row.kind==='item').map(row=>row.item.key))),items.map(item=>item.key));
 assert.ok(pages.length<w.materialPages(items,13,{item:2,folder:2}).length);
});
