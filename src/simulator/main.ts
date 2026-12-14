import { ClubEvent, ResultRow } from '../domain/types';
import { Season } from './scenario';

/**
 * Timer simulator.
 *   live   (default, used by docker compose): a new race every RACE_EVERY_S seconds, events
 *          trickle in while the app runs, faults included.
 *   verify: sends a fixed, seeded season under a unique prefix, then checks the app's results
 *          against the simulator's own ground truth. Exit code 1 on any mismatch.
 */

const APP_URL = process.env.APP_URL ?? 'http://localhost:3000';
const mode = process.argv[2] ?? 'live';

async function post(e: ClubEvent): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(`${APP_URL}/events`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(e),
        signal: AbortSignal.timeout(5000),
      });
      if (res.ok) return;
      if (res.status < 500) throw new Error(`rejected ${res.status}: ${await res.text()}`);
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('rejected')) throw err;
      if (attempt >= 60) throw err;
    }
    await sleep(1000); // app not up yet or a blip: retry, exactly like a real timer
  }
}

async function getResults(raceId: string): Promise<ResultRow[]> {
  const res = await fetch(`${APP_URL}/races/${encodeURIComponent(raceId)}/results`);
  if (!res.ok) throw new Error(`results ${raceId}: ${res.status}`);
  return (await res.json()) as ResultRow[];
}

async function live(): Promise<void> {
  const every = Number(process.env.RACE_EVERY_S ?? 60);
  const start = Date.now();
  const season = new Season({
    seed: Date.now() % 1e9,
    // A restarted simulator cannot remember its timers' clock state, so each run is a new
    // set of timers, birds and races. Reusing ids would mix two histories in one timer.
    prefix: `live-${new Date().toISOString().slice(5, 16).replace(/[-:T]/g, '')}-`,
    seqBase: 0,
    // Replays a season: one race day per RACE_EVERY_S, starting 90 days back. Race days never
    // overlap, so each timer's true time only moves forward, like a real one.
    releaseAt: (k) => {
      const day = new Date(start - 90 * 86_400_000 + k * 86_400_000);
      return new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), 6, 0, 0));
    },
  });
  for (;;) {
    const race = season.nextRace();
    const pause = (every * 1000 * 0.8) / race.events.length;
    log(`race ${race.raceId}: sending ${race.events.length} events`);
    for (const e of race.events) {
      await post(e);
      await sleep(pause);
    }
    log(`race ${race.raceId}: done, expected winner ${race.expected[0]?.ring ?? 'none'}`);
    await sleep(every * 200);
  }
}

async function verify(): Promise<void> {
  const seed = Number(process.env.SEED ?? 42);
  const races = Number(process.env.RACES ?? 6);
  const prefix = `v${Date.now().toString(36)}-`;
  const season = new Season({
    seed,
    prefix,
    seqBase: 0,
    releaseAt: (k) => new Date(Date.UTC(2026, 5, 6 + 7 * k, 7, 0, 0)), // Saturdays from 6 June
  });
  let failed = 0;
  const generated = Array.from({ length: races }, () => season.nextRace());
  // Send the whole season in one random order (races, timers and owners mixed), as hostile as it gets.
  const all = shuffled(generated.flatMap((g) => g.events), seed);
  for (const e of all) await post(e);
  for (const g of generated) {
    const got = await getResults(g.raceId);
    const ok = JSON.stringify(got) === JSON.stringify(g.expected);
    log(`${ok ? 'PASS' : 'FAIL'} ${g.raceId}: ${got.length} ranked`);
    if (!ok) {
      failed++;
      console.log('  expected', JSON.stringify(g.expected));
      console.log('  got     ', JSON.stringify(got));
    }
  }
  log(`${races - failed}/${races} races match the simulator's ground truth (seed ${seed}, ${all.length} events)`);
  process.exit(failed ? 1 : 0);
}

function shuffled<T>(xs: T[], seed: number): T[] {
  const a = [...xs];
  let x = seed || 1;
  const r = () => ((x = (x * 48271) % 2147483647) / 2147483647);
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const log = (m: string) => console.log(`[simulator] ${m}`);

(mode === 'verify' ? verify() : live()).catch((err) => {
  console.error(err);
  process.exit(1);
});
