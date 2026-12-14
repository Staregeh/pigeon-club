import { speedMPerMin } from '../domain/speed';
import { ClubEvent, Entry, ResultRow } from '../domain/types';

/**
 * Generates a season of races the way real timers would report it, with the faults the
 * protocol warns about. It also keeps the ground truth (true arrival times), so it can
 * say what the results must be without using the app's own logic: an independent oracle.
 *
 * Faults per race:
 * - birds entering the loft before release, coming in twice, birds that were not entered
 * - lost birds (never arrive)
 * - power cuts mid-race: clock resets, power_on, judge's clock_check later (sometimes much later)
 * - one loft whose clock runs a few minutes behind from the start (the cheat to catch);
 *   a judge's check at the end of each race exposes and corrects it
 * - a lost ring: entry has the old ring, the timer reads the new one; the owner reports late,
 *   or forgets (that bird then cannot be ranked)
 * - retries (duplicates), shuffled order, one timer silent until the end of the race
 */

export interface Options {
  seed: number;
  prefix: string; // keeps runs apart in one database
  seqBase: number; // seq must keep growing across simulator restarts
  releaseAt: (raceIndex: number) => Date;
}

interface Loft {
  id: string;
  timerId: string;
  rings: string[]; // last one is never entered: it just flies home
  cheatMs: number; // clock behind true time before any power cut
}

interface TimerState {
  seq: number;
  offsetMs: number; // true - clock for the current segment
}

export interface GeneratedRace {
  raceId: string;
  events: ClubEvent[]; // in send order, with duplicates
  expected: ResultRow[];
}

const RESET_CLOCK = Date.parse('2000-01-01T00:00:00Z');
// Timers tick in whole seconds: every true time is whole seconds too, so clock readings are exact.
const sec = (ms: number) => Math.round(ms / 1000) * 1000;
const iso = (ms: number) => new Date(Math.round(ms / 1000) * 1000).toISOString().replace('.000Z', 'Z');

export class Season {
  private rnd: () => number;
  private lofts: Loft[];
  private timers = new Map<string, TimerState>();
  private raceIndex = 0;
  private currentRing = new Map<string, string>(); // original ring -> ring on the leg now

  constructor(private opt: Options) {
    this.rnd = mulberry32(opt.seed);
    this.lofts = Array.from({ length: 5 }, (_, i) => ({
      id: `${opt.prefix}loft-${i + 1}`,
      timerId: `${opt.prefix}timer-${i + 1}`,
      rings: Array.from({ length: 4 }, (_, j) => `${opt.prefix}UA-26-${String(i * 10 + j + 1).padStart(4, '0')}`),
      cheatMs: i === 1 ? -180_000 : 0, // loft-2's clock is 3 minutes behind: its birds look faster
    }));
    for (const l of this.lofts) {
      this.timers.set(l.timerId, { seq: opt.seqBase, offsetMs: -l.cheatMs });
      for (const r of l.rings) this.currentRing.set(r, r);
    }
  }

  nextRace(): GeneratedRace {
    const k = this.raceIndex++;
    const raceId = `${this.opt.prefix}race-${String(k + 1).padStart(2, '0')}`;
    const release = this.opt.releaseAt(k).getTime();
    const r = this.rnd;
    const pick = <T>(xs: T[]) => xs[Math.floor(r() * xs.length)];

    const distances = Object.fromEntries(this.lofts.map((l) => [l.id, Math.round(50_000 + r() * 200_000)]));
    const entries: Entry[] = this.lofts.flatMap((l) =>
      l.rings.slice(0, 3).map((ring) => ({ ring: this.currentRing.get(ring)!, loft_id: l.id })),
    );

    // A lost ring: the entry was made with the old ring, the bird now wears a new one.
    const swapped = pick(entries);
    const original = [...this.currentRing].find(([, cur]) => cur === swapped.ring)![0];
    const newRing = `${swapped.ring}-R${k + 1}`;
    this.currentRing.set(original, newRing);
    const ownerForgets = k % 3 === 2;

    const timed: { at: number; ev: ClubEvent }[] = []; // true time, for timer-ordered seq
    const expected: (ResultRow & { at: number })[] = [];

    for (const loft of this.lofts) {
      for (const ring of loft.rings) {
        const wearing = this.currentRing.get(ring)!;
        const entered = entries.find((e) => e.ring === wearing || (e.ring === swapped.ring && wearing === newRing));
        if (r() < 0.1) continue; // lost bird
        const flightMs = (distances[loft.id] / (900 + r() * 700)) * 60_000;
        const arrive = release + Math.round(flightMs / 1000) * 1000;
        if (r() < 0.3) timed.push({ at: sec(release - 600_000 - r() * 1_800_000), ev: this.arrival(loft, raceId, wearing) });
        timed.push({ at: arrive, ev: this.arrival(loft, raceId, wearing) });
        if (r() < 0.3) timed.push({ at: sec(arrive + 300_000 + r() * 1_200_000), ev: this.arrival(loft, raceId, wearing) });
        if (entered && !(wearing === newRing && ownerForgets)) {
          expected.push({ ring: entered.ring, speed_m_per_min: speedMPerMin(distances[loft.id], arrive - release), at: arrive });
        }
      }
    }

    // Power cuts in the middle of the race for some timers; the judge checks all clocks after the race.
    const lastArrival = Math.max(...timed.map((t) => t.at));
    for (const loft of this.lofts) {
      if (loft.cheatMs === 0 && r() < 0.35) {
        timed.push({ at: sec(release + r() * (lastArrival - release)), ev: { type: 'power_on', timer_id: loft.timerId, seq: 0, clock: '' } });
      }
      timed.push({ at: lastArrival + 600_000, ev: { type: 'clock_check', timer_id: loft.timerId, seq: 0, clock: '', true_time: '' } });
    }

    // Number and stamp timer events in true-time order, the way a timer would.
    timed.sort((a, b) => a.at - b.at);
    const sent: ClubEvent[] = [];
    for (const t of timed) {
      const e = t.ev;
      if (e.type === 'ring_replaced' || e.type === 'race') continue;
      const st = this.timers.get(e.timer_id)!;
      e.seq = ++st.seq;
      if (e.type === 'power_on') {
        st.offsetMs = t.at - RESET_CLOCK - Math.floor(r() * 3600) * 1000; // reset to around the epoch of 2000
      }
      e.clock = iso(t.at - st.offsetMs);
      if (e.type === 'clock_check') e.true_time = iso(t.at);
      sent.push(e);
    }

    const race: ClubEvent = { type: 'race', race_id: raceId, release_at: iso(release), entries, distances_m: distances };
    const replaced: ClubEvent = { type: 'ring_replaced', old_ring: swapped.ring, new_ring: newRing };

    // Delivery: the race first (the club registers before the start), timer events shuffled
    // within each timer's batch, one timer silent until the end, retries duplicated.
    const silent = pick(this.lofts).timerId;
    const now = shuffle(sent.filter((e) => 'timer_id' in e && e.timer_id !== silent), r);
    const late = sent.filter((e) => 'timer_id' in e && e.timer_id === silent);
    const ordered: ClubEvent[] = [race, ...now, ...shuffle(late, r)];
    if (!ownerForgets) ordered.push(replaced); // the owner reports after the race
    const withRetries = ordered.flatMap((e) => (r() < 0.1 ? [e, e] : [e]));

    expected.sort((a, b) => b.speed_m_per_min - a.speed_m_per_min || a.at - b.at || a.ring.localeCompare(b.ring));
    return { raceId, events: withRetries, expected: expected.map(({ ring, speed_m_per_min }) => ({ ring, speed_m_per_min })) };
  }

  private arrival(loft: Loft, raceId: string, ring: string): ClubEvent {
    return { type: 'arrival', timer_id: loft.timerId, seq: 0, race_id: raceId, ring, clock: '' };
  }
}

function shuffle<T>(xs: T[], r: () => number): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
