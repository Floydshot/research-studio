import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { berlinRefreshWindow, refreshBatchIsCurrent, runRefreshScheduler, runIntradayScheduler, runNewsScheduler } from '../server/refresh-scheduler.mjs';

let checks = 0;
const eq = (actual, expected, note) => { assert.deepEqual(actual, expected, note); checks++; };
const yes = (value, note) => { assert.ok(value, note); checks++; };
const TOKEN = 'test_scheduler_token_not_a_real_credential';
const winterDue = Date.parse('2026-11-24T06:30:00Z');
const minute = 60_000;

class D1 {
  constructor() { this.sqlite = new DatabaseSync(':memory:'); this.creates = 0; }
  prepare(sql) {
    if (sql.startsWith('CREATE TABLE')) this.creates++;
    const statement = this.sqlite.prepare(sql);
    return {
      bind: (...values) => ({
        first: async () => statement.get(...values) || null,
        run: async () => statement.run(...values)
      }),
      run: async () => statement.run()
    };
  }
  row() { return this.sqlite.prepare('SELECT * FROM refresh_scheduler_days').get(); }
}

function batch(due = winterDue) {
  const started = new Date(due + 5_000).toISOString();
  const retrieved = new Date(due + 30_000).toISOString();
  return { refresh_batch: {
    version: 1, id: started, started_at: started, completed_at: new Date(due + minute).toISOString(), status: 'live',
    stock_counts: { live: 54 },
    providers: {
      yahoo: { status: 'live', complete_stock_count: 54, stock_count: 54 },
      cnn: { status: 'live', retrieved_at: retrieved }, ecb: { status: 'live', retrieved_at: retrieved }
    }
  } };
}

function fixture(options = {}) {
  const clock = { value: options.now ?? winterDue }, db = options.db || new D1();
  const state = { payload: options.payload || batch(winterDue - 86400000), runs: [], posts: [], requests: [], dispatchStatus: 204, ...options };
  let uuidCounter = 0;
  const dependencies = {
    now: () => clock.value,
    randomUUID: () => `00000000-0000-4000-8000-${String(++uuidCounter).padStart(12, '0')}`,
    fetchFn: async (url, request) => {
      const target = new URL(url);
      state.requests.push({ url, method: request.method || 'GET' });
      if (target.origin === 'https://floydshot.github.io') {
        eq(request.headers.Authorization, undefined, 'GitHub token never sent to public data host');
        if (target.pathname.endsWith('refresh-status.json') && state.sidecarMissing) return new Response(null, { status: 404 });
        const full = target.pathname.endsWith('/data.json');
        const payload = full && state.fullPayload !== undefined ? state.fullPayload : state.payload;
        return new Response(JSON.stringify(payload), { status: (full && state.fullFeedStatus) || state.feedStatus || 200 });
      }
      if (target.origin === 'https://raw.githubusercontent.com') {
        eq(target.pathname, '/Floydshot/research-studio/main/data.json');
        eq(request.headers.Authorization, undefined, 'GitHub token never sent to raw data host');
        eq(request.method, undefined, 'raw fallback is read-only');
        return new Response(JSON.stringify(state.rawPayload ?? null), { status: state.rawPayload ? 200 : 404 });
      }
      eq(target.origin, 'https://api.github.com', 'credential destination is fixed');
      eq(request.headers.Authorization, `Bearer ${TOKEN}`);
      if (target.pathname.endsWith('/runs')) {
        if (state.slowRuns) await new Promise(resolve => setTimeout(resolve, 10));
        const page = Number(target.searchParams.get('page'));
        return new Response(JSON.stringify(state.malformedRuns ? {} : { workflow_runs: state.runs }), {
          status: state.listStatus || 200,
          headers: state.morePages ? { Link: '<https://api.github.com/ignored>; rel="next"' } : {}
        });
      }
      yes(target.pathname.endsWith('/dispatches'), 'only workflow dispatch write allowed');
      state.posts.push(JSON.parse(request.body));
      if (state.dispatchThrows) throw new Error('sensitive upstream content must not be logged');
      return new Response(state.dispatchStatus === 204 ? null : JSON.stringify({ workflow_run_id: 12345 }), { status: state.dispatchStatus });
    }
  };
  return { clock, db, state, run: (controller = {}) => runRefreshScheduler(controller, { DB: db, GITHUB_REFRESH_TOKEN: TOKEN }, dependencies), dependencies };
}

// Both clock changes retain 07:30 local, including the exact transition Sundays.
for (const [date, due] of [
  ['2026-03-28', '06:30'], ['2026-03-29', '05:30'],
  ['2026-10-24', '05:30'], ['2026-10-25', '06:30'], ['2026-11-24', '06:30']
]) {
  const at = Date.parse(`${date}T${due}:00Z`), window = berlinRefreshWindow(at);
  eq(window.day, date); eq(window.dueAt, at); eq(window.inWindow, true);
  if (date !== '2026-11-24') {
    eq((await runRefreshScheduler({}, {}, {now:()=>at})).outcome,'weekend','weekend does not touch storage or credentials');
    eq((await runRefreshScheduler({}, {}, {now:()=>at+105*minute})).outcome,'weekend','weekend skips the catch-up too');
  }
  eq(berlinRefreshWindow(at - 1).inWindow, false, 'never early');
  eq(berlinRefreshWindow(at + 55 * minute + 59_999).inWindow, true, '08:25 check accepted');
  eq(berlinRefreshWindow(at + 56 * minute).inWindow, false, 'no late uncontrolled dispatch');
  eq(berlinRefreshWindow(at + 105 * minute - 1).inWindow, false, 'gap between morning and catch-up');
  eq(berlinRefreshWindow(at + 105 * minute).catchup, true, '09:15 local on either side of DST');
  eq(berlinRefreshWindow(at + 130 * minute + 59_999).catchup, true, '09:40 check accepted');
  eq(berlinRefreshWindow(at + 131 * minute).inWindow, false, 'catch-up ends before 09:41');
}

const fresh = batch(), window = berlinRefreshWindow(winterDue);
eq(refreshBatchIsCurrent(fresh, window, winterDue + 2 * minute), true, 'all securities and shared providers are current');
const partial = structuredClone(fresh);
partial.refresh_batch.status = 'partial';
partial.refresh_batch.stock_counts = { live: 34, partial: 20 };
Object.assign(partial.refresh_batch.providers.yahoo, { status: 'partial', complete_stock_count: 34 });
eq(refreshBatchIsCurrent(partial, window, winterDue + 2 * minute), false, 'honest partial stock batch must be repaired');
const completeWithZeroes = structuredClone(fresh);
completeWithZeroes.refresh_batch.stock_counts = { live: 54, partial: 0, stale: 0, initial: 0 };
eq(refreshBatchIsCurrent(completeWithZeroes, window, winterDue + 2 * minute), true, 'explicit zero gaps are complete');
for (const mutate of [
  value => { value.refresh_batch.status = 'partial'; },
  value => { value.refresh_batch.status = 'stale'; },
  value => { value.refresh_batch.id = 'wrong'; },
  value => { value.refresh_batch.started_at = new Date(winterDue - minute).toISOString(); value.refresh_batch.id = value.refresh_batch.started_at; },
  value => { value.refresh_batch.providers.yahoo.complete_stock_count = 0; },
  value => { value.refresh_batch.providers.yahoo.complete_stock_count = '52'; },
  value => { value.refresh_batch.providers.yahoo.complete_stock_count = true; },
  value => { value.refresh_batch.providers.yahoo.status = 'partial'; },
  value => { delete value.refresh_batch.providers.yahoo.stock_count; },
  value => { value.refresh_batch.providers.yahoo.stock_count = 0; value.refresh_batch.providers.yahoo.complete_stock_count = 0; },
  value => { value.refresh_batch.providers.yahoo.stock_count = '54'; },
  value => { value.refresh_batch.providers.yahoo.stock_count = true; },
  value => { value.refresh_batch.providers.yahoo.stock_count = 53; },
  value => { value.refresh_batch.providers.yahoo.stock_count = Number.MAX_SAFE_INTEGER + 1; value.refresh_batch.providers.yahoo.complete_stock_count = Number.MAX_SAFE_INTEGER + 1; },
  value => { delete value.refresh_batch.stock_counts; },
  value => { value.refresh_batch.stock_counts = null; },
  value => { value.refresh_batch.stock_counts = []; },
  value => { value.refresh_batch.stock_counts = {}; },
  value => { value.refresh_batch.stock_counts.live = '54'; },
  value => { value.refresh_batch.stock_counts.live = true; },
  value => { value.refresh_batch.stock_counts.live = 53; },
  value => { value.refresh_batch.stock_counts.partial = 1; },
  value => { value.refresh_batch.stock_counts.stale = 1; },
  value => { value.refresh_batch.stock_counts.initial = 1; },
  value => { value.refresh_batch.stock_counts.partial = -1; },
  value => { value.refresh_batch.stock_counts.partial = 0.5; },
  value => { value.refresh_batch.stock_counts.partial = false; },
  value => { value.refresh_batch.stock_counts.unknown = 0; },
  value => { value.refresh_batch.providers.cnn.status = 'previous'; },
  value => { value.refresh_batch.providers.ecb.retrieved_at = new Date(winterDue - minute).toISOString(); },
  value => { value.refresh_batch.completed_at = new Date(winterDue + 20 * minute).toISOString(); }
]) {
  const invalid = structuredClone(fresh); mutate(invalid);
  eq(refreshBatchIsCurrent(invalid, window, winterDue + 2 * minute), false);
}

let f = fixture({ now: winterDue - 1 });
eq((await f.run()).outcome, 'outside_window'); eq(f.db.creates, 0); eq(f.state.requests.length, 0);
f = fixture();
eq((await f.run({ scheduledTime: winterDue - 86400000 })).outcome, 'old_scheduled_event'); eq(f.state.requests.length, 0);
await assert.rejects(() => runRefreshScheduler({}, { DB: f.db }, f.dependencies), /missing_github_token/); checks++;
eq(f.state.requests.length, 0, 'missing credentials cause no network transmission');

f = fixture({ now: winterDue + 2 * minute, payload: fresh });
eq((await f.run()).outcome, 'complete'); eq(f.state.posts.length, 0); eq(f.db.row().outcome, 'complete');
const count = f.state.requests.length;
eq((await f.run()).outcome, 'already_complete'); eq(f.state.requests.length, count, 'complete day makes no further network calls'); eq(f.db.creates, 1, 'schema initialized once per binding');

f = fixture({ now: winterDue + 2 * minute, payload: fresh, sidecarMissing: true });
eq((await f.run()).outcome, 'complete'); eq(f.state.requests.length, 2, 'rollout supports old Pages without sidecar');

f = fixture({ now: winterDue + 2 * minute, payload: partial });
eq((await f.run()).outcome, 'dispatched', 'partial publication starts a bounded repair attempt');
eq(f.state.posts.length, 1); eq(f.db.row().outcome, 'dispatched');
f.clock.value += 10 * minute;
eq((await f.run()).attempts, 2, 'still-partial publication remains eligible for the next repair');
eq(f.state.posts.length, 2);
f.state.payload = fresh;
eq((await f.run()).outcome, 'complete', 'repair stops after full publication');
eq(f.state.posts.length, 2);

// Both generations of the dispatch API are accepted, with least-privilege inputs.
for (const dispatchStatus of [200, 204]) {
  f = fixture({ dispatchStatus });
  const outcome = await f.run();
  eq(outcome.outcome, 'dispatched'); eq(outcome.attempts, 1);
  eq(outcome.run_id, dispatchStatus === 200 ? 12345 : null);
  eq(f.state.posts[0].ref, 'main'); eq(f.state.posts[0].inputs.scheduler_day, '2026-11-24');
  yes(/^[0-9a-f-]{36}$/.test(f.state.posts[0].inputs.request_id));
  eq(f.db.row().outcome, 'dispatched', 'dispatch is never labelled refresh complete');
}

f = fixture();
await f.run();
f.clock.value += 5 * minute;
eq((await f.run()).outcome, 'awaiting_registration'); eq(f.state.posts.length, 1, 'no immediate duplicate when accepted run is not visible yet');
f.clock.value += 5 * minute;
eq((await f.run()).attempts, 2);
f.clock.value += 10 * minute;
eq((await f.run()).attempts, 3);
f.clock.value += 10 * minute;
eq((await f.run()).outcome, 'attempts_exhausted'); eq(f.state.posts.length, 3, 'hard bound on daily dispatch attempts');
f.state.payload = batch(winterDue + 29 * minute); f.clock.value += 2 * minute;
eq((await f.run()).outcome, 'complete', 'third attempt can still complete after budget exhausted');

async function afterSecondMorningFailure() {
  const f = fixture();
  const runAt = minuteOffset => new Date(winterDue + minuteOffset * minute).toISOString();
  const failRun = (offset, id) => ({
    id, event: 'workflow_dispatch', status: 'completed', conclusion: 'failure',
    created_at: runAt(offset), updated_at: runAt(offset + 2),
    display_title: `refresh-2026-11-24-${f.state.posts.at(-1).inputs.request_id}`
  });
  eq((await f.run()).attempts, 1, 'first attempt starts at 07:30');
  f.state.runs.push(failRun(0, 1000));
  f.clock.value = winterDue + 5 * minute;
  eq((await f.run()).attempts, 2, 'second attempt starts at 07:35 when the first failed');
  f.state.runs.push(failRun(5, 1001));
  f.clock.value = winterDue + 10 * minute;
  f.state.payload = batch(winterDue + 5 * minute);
  const published = f.state.payload.refresh_batch;
  published.status = 'partial';
  published.stock_counts = { live: 52, partial: 2 };
  Object.assign(published.providers.yahoo, { status: 'partial', complete_stock_count: 52 });
  f.state.fullPayload = {
    refresh_batch: structuredClone(published),
    refresh_repairs: { version: 1, unresolved: [{ ticker: 'EXAMPLE.DE', fields: ['returns', 'price_returns'] }] }
  };
  return f;
}

f = await afterSecondMorningFailure();
eq((await f.run()).outcome, 'deferred_yahoo_history', 'strictly confirmed return gaps move the third attempt');
eq(f.state.posts.length, 2);
const fullFetches = () => f.state.requests.filter(request => new URL(request.url).pathname.endsWith('/data.json')).length;
eq(fullFetches(), 1);
f.clock.value += 5 * minute;
eq((await f.run()).outcome, 'deferred_yahoo_history');
eq(fullFetches(), 1, 'durable deferral avoids repeatedly downloading market data');
f.clock.value = winterDue + 105 * minute;
const active = { id: 1002, event: 'workflow_dispatch', status: 'in_progress', created_at: new Date(f.clock.value - minute).toISOString() };
f.state.runs.push(active);
eq((await f.run()).outcome, 'running', 'scheduled catch-up yields to an active manual refresh');
eq(f.db.row().outcome, 'deferred_yahoo_history', 'checking an active run retains the deferral');
f.state.runs.pop();
f.clock.value += 5 * minute;
eq((await f.run()).attempts, 3, 'third attempt starts in the catch-up window after the active run');
f.clock.value += 10 * minute;
eq((await f.run()).outcome, 'attempts_exhausted');
eq(f.state.posts.length, 3, 'late catch-up still honors the daily cap');
f.state.payload = batch(f.clock.value);
f.clock.value += 5 * minute;
eq((await f.run()).outcome, 'complete', 'late full publication clears exhausted status');

f = await afterSecondMorningFailure();
await f.run();
f.clock.value = winterDue + 105 * minute;
eq((await f.run()).attempts, 3, 'an idle catch-up starts promptly at 09:15');
eq(f.state.posts.length, 3);

f = await afterSecondMorningFailure();
await f.run();
f.clock.value = winterDue + 105 * minute;
f.state.payload = batch(winterDue + 70 * minute);
eq((await f.run()).outcome, 'complete', 'intervening manual publication prevents late dispatch');
eq(f.state.posts.length, 2);

const rawFetches = f => f.state.requests.filter(request => new URL(request.url).hostname === 'raw.githubusercontent.com').length;
f = await afterSecondMorningFailure();
f.state.payload = structuredClone(f.state.fullPayload);
f.state.fullFeedStatus = 503;
eq((await f.run()).outcome, 'deferred_yahoo_history', 'current status proof preserves the after-open retry while the full feed is unavailable');
eq(fullFetches(), 0, 'compact status proof avoids reading the full dataset');
eq(rawFetches(f), 0);

f = await afterSecondMorningFailure();
const firstBatch = batch().refresh_batch;
firstBatch.status = 'partial';
firstBatch.stock_counts = { live: 52, partial: 2 };
Object.assign(firstBatch.providers.yahoo, { status: 'partial', complete_stock_count: 52 });
f.state.payload = { refresh_batch: firstBatch, refresh_repairs: structuredClone(f.state.fullPayload.refresh_repairs) };
eq((await f.run()).outcome, 'deferred_yahoo_history', 'lagging status sidecar cannot mask failed run proof in full Pages data');
eq(rawFetches(f), 0);

f = await afterSecondMorningFailure();
f.state.fullPayload = batch(winterDue + 8 * minute);
eq((await f.run()).outcome, 'complete', 'a healthy full Pages batch prevents a repeat despite a stale sidecar');
eq(f.state.posts.length, 2);
eq(rawFetches(f), 0);

for (const hideFull of [
  f => { f.state.fullFeedStatus = 503; },
  f => { f.state.fullPayload = batch(winterDue - 86400000); },
  f => { f.state.fullPayload.refresh_batch.id = 'mismatched batch'; }
]) {
  f = await afterSecondMorningFailure();
  f.state.rawPayload = structuredClone(f.state.fullPayload);
  hideFull(f);
  eq((await f.run()).outcome, 'deferred_yahoo_history', 'raw committed snapshot can confirm the failed run independently');
  eq(rawFetches(f), 1);
  f.clock.value = winterDue + 105 * minute;
  eq((await f.run()).attempts, 3, 'verified raw proof keeps the 09:15 catch-up');
}

for (const leaveStale of [false, true]) {
  f = await afterSecondMorningFailure();
  const confirmed = f.state.fullPayload;
  f.state.fullFeedStatus = 503;
  if (leaveStale) {
    f.state.rawPayload = structuredClone(confirmed);
    f.state.rawPayload.refresh_batch = batch(winterDue - 86400000).refresh_batch;
  }
  eq((await f.run()).outcome, 'awaiting_history_publication', 'unavailable or stale data allows one publication grace check');
  eq((await f.run()).outcome, 'awaiting_history_publication', 'a duplicate event in the same slot cannot consume the grace');
  eq(f.state.posts.length, 2);
  f.clock.value += 5 * minute;
  if (!leaveStale) f.state.fullFeedStatus = 200;
  eq((await f.run()).outcome, leaveStale ? 'dispatched' : 'deferred_yahoo_history');
  f.clock.value = winterDue + 105 * minute;
  eq((await f.run()).outcome, leaveStale ? 'catchup_not_needed' : 'dispatched');
  eq(f.state.posts.length, 3, 'the grace does not increase the dispatch budget');
}

for (const mutate of [
  f => { f.state.fullPayload.refresh_batch.providers.ecb.status = 'previous'; },
  f => { f.state.fullPayload.refresh_repairs.unresolved[0].fields.push('price'); },
  f => { f.state.fullPayload.refresh_repairs.unresolved[0].ticker = 'EXAMPLE'; },
  f => { f.state.fullPayload.refresh_repairs.unresolved = []; }
]) {
  f = await afterSecondMorningFailure();
  f.state.rawPayload = structuredClone(f.state.fullPayload);
  mutate(f);
  eq((await f.run()).attempts, 3, 'latest full Pages non-history gap preserves the standard morning retry');
  eq(rawFetches(f), 0, 'raw fallback cannot override valid latest Pages evidence');
  f.clock.value = winterDue + 105 * minute;
  eq((await f.run()).outcome, 'catchup_not_needed');
  eq(f.state.posts.length, 3);
}
f = fixture({ now: winterDue + 105 * minute, payload: partial });
eq((await f.run()).outcome, 'catchup_not_needed', 'arbitrary partial batch cannot start fresh late attempts');
eq(f.state.posts.length, 0);

f = fixture();
await f.run();
const requestId = f.state.posts[0].inputs.request_id;
f.clock.value += 20 * minute;
f.state.runs = [{ id: 777, created_at: new Date(winterDue).toISOString(), status: 'queued', display_title: `refresh-2026-11-24-${requestId}` }];
eq((await f.run()).outcome, 'running'); eq(f.state.posts.length, 1, 'queued run suppresses duplicates beyond grace');
f.state.runs[0] = { ...f.state.runs[0], status: 'completed', conclusion: 'failure', updated_at: new Date(f.clock.value).toISOString() };
eq((await f.run()).outcome, 'dispatched'); eq(f.state.posts.length, 2, 'confirmed failure may retry');

f = fixture({ runs: [{ id: 778, event: 'push', status: 'in_progress', created_at: new Date(winterDue).toISOString() }] });
eq((await f.run()).outcome, 'dispatched'); eq(f.state.posts.length, 1, 'UI-only push deployment does not block market dispatch');
f = fixture({ runs: [{ id: 779, event: 'workflow_dispatch', status: 'queued', created_at: new Date(winterDue).toISOString(), display_title: 'Research Studio News · 2026-11-24T06:23:00.000Z' }] });
eq((await f.run()).outcome, 'dispatched'); eq(f.state.posts.length, 1, 'the independent News job does not block market dispatch');
f = fixture({ runs: [{ id: 779, event: 'workflow_dispatch', status: 'queued', created_at: new Date(winterDue).toISOString() }] });
eq((await f.run()).outcome, 'running'); eq(f.state.posts.length, 0, 'actual market dispatch suppresses duplicates');

f = fixture();
await f.run();
f.clock.value += 5 * minute;
f.state.runs = [{ id: 888, created_at: new Date(winterDue).toISOString(), updated_at: new Date(f.clock.value).toISOString(), status: 'completed', conclusion: 'success', display_title: `refresh-2026-11-24-${f.state.posts[0].inputs.request_id}` }];
eq((await f.run()).outcome, 'awaiting_publication'); eq(f.state.posts.length, 1);
f.state.payload = batch();
eq((await f.run()).outcome, 'complete');

f = fixture({ dispatchThrows: true });
eq((await f.run()).outcome, 'dispatch_uncertain');
f.clock.value += 5 * minute;
eq((await f.run()).outcome, 'awaiting_registration'); eq(f.state.posts.length, 1, 'ambiguous network failure is not immediately retried');

f = fixture({ malformedRuns: true });
eq((await f.run()).outcome, 'check_failed'); eq(f.state.posts.length, 0); eq(f.db.row().attempts, 0);
f = fixture({ morePages: true });
eq((await f.run()).code, 'github_run_list_truncated'); eq(f.state.posts.length, 0, 'unknown active runs fail closed');
f = fixture({ listStatus: 403 });
await assert.rejects(() => f.run(), /permission_denied/); checks++; eq(f.state.posts.length, 0);
f = fixture({ dispatchStatus: 401 });
await assert.rejects(() => f.run(), /permission_denied/); checks++; eq(f.db.row().attempts, 1); eq(f.db.row().lease_token, null);

f = fixture({ slowRuns: true });
const parallel = await Promise.all([f.run(), f.run()]);
eq(f.state.posts.length, 1, 'SQLite atomic lease protects overlapping Cron events');
yes(parallel.some(item => item.outcome === 'lease_busy')); eq(f.db.row().attempts, 1);

// A fresh publisher can invalidate an existing lease before its dispatch CAS.
f = fixture({ now: winterDue + 2 * minute });
const originalFetch = f.dependencies.fetchFn;
let unblock, observedRuns;
const reachedRuns = new Promise(resolve => { observedRuns = resolve; });
const pauseRuns = new Promise(resolve => { unblock = resolve; });
f.dependencies.fetchFn = async (url, options) => {
  if (new URL(url).pathname.endsWith('/runs')) { observedRuns(); await pauseRuns; }
  return originalFetch(url, options);
};
const inFlight = f.run();
await reachedRuns;
f.state.payload = fresh;
eq((await f.run()).outcome, 'complete');
unblock();
eq((await inFlight).outcome, 'lease_lost'); eq(f.state.posts.length, 0); eq(f.db.row().outcome, 'complete');

f = fixture({ feedStatus: 503 });
eq((await f.run()).outcome, 'dispatched', 'one bounded refresh can repair an unreachable feed');

console.log(`PASS ${checks} scheduler checks: DST, full-provider freshness, real SQLite leases, retries, ambiguous dispatches, no private state or credentials used.`);

// Cloudflare quote-only schedule opens with the listing clock and claims each slot once.
{
  const f=fixture(), env={DB:f.db,GITHUB_REFRESH_TOKEN:TOKEN};
  const at=(iso,delay=0)=>{
    const slot=Date.parse(iso);f.clock.value=slot+delay;
    return runIntradayScheduler({scheduledTime:slot},env,f.dependencies);
  };
  eq((await at('2026-12-18T14:50:00Z')).outcome,'dispatched','intraday quote dispatch during regular trading');
  eq(f.state.posts[0].inputs,{quotes_only:true,quote_slot:'2026-12-18T14:50:00.000Z'});
  eq((await at('2026-12-18T14:50:00Z')).outcome,'slot_already_claimed');
  eq((await at('2026-12-18T15:00:00Z',10*minute)).outcome,'old_scheduled_event');
  eq((await at('2026-12-18T15:00:00Z')).outcome,'dispatched');
  eq((await at('2026-12-18T21:40:00Z')).outcome,'market_closed');
  eq((await at('2026-12-19T15:00:00Z')).outcome,'market_closed');
  eq((await at('2026-12-21T00:00:00Z')).outcome,'dispatched','Tokyo Monday session begins at midnight UTC');
  eq((await at('2027-03-15T13:40:00Z')).outcome,'dispatched','New York daylight saving is independent of Berlin');
  f.state.dispatchStatus=429;
  eq((await at('2027-03-15T13:50:00Z')).outcome,'dispatch_rejected');
  f.state.dispatchStatus=204;
  eq((await at('2027-03-15T14:00:00Z')).outcome,'dispatched','next slot recovers from rejected dispatch');
  eq(f.state.posts.length,6,'duplicate, late, and closed slots produce no dispatch');
  console.log('PASS Cloudflare intraday cadence, exchange clocks, duplicate and rejected slots.');
}

{
  const f=fixture(), env={DB:f.db,GITHUB_REFRESH_TOKEN:TOKEN};
  const saturday = Date.parse('2026-12-19T02:23:00Z');
  f.clock.value=saturday+54_000;
  const run = scheduledTime=>runNewsScheduler({scheduledTime},env,f.dependencies);
  const parallel = await Promise.all([run(saturday),run(saturday+54_000)]);
  eq(parallel.map(result=>result.outcome).sort(),['dispatched','slot_already_claimed']);
  eq(f.state.posts,[{ref:'main',inputs:{news_only:true,news_slot:'2026-12-19T02:23:00.000Z'}}],
    'one News-only workflow refresh per slot even on Saturday night');
  for (const offset of [30, 60, 90]) {
    const wireSlot=saturday+offset*minute;
    f.clock.value=wireSlot;
    eq((await run(wireSlot)).outcome,'issuer_schedule_not_due','wire-only slots avoid additional Actions runs');
  }
  const nextSlot=saturday+120*minute;
  f.clock.value=nextSlot;
  eq((await run(saturday)).outcome,'old_scheduled_event');
  f.state.dispatchStatus=429;
  eq((await run(nextSlot)).outcome,'dispatch_rejected');
  eq((await run(nextSlot)).outcome,'slot_already_claimed');
  f.clock.value+=120*minute;
  f.state.dispatchStatus=204;
  eq((await run(f.clock.value)).outcome,'dispatched');
  eq(f.state.posts.length,3,'no retries outside the next regular News slot');
  console.log('PASS Cloudflare two-hour News cadence, weekend access, atomic deduplication and recovery.');
}
