import { buildClocks, TimerClock } from './clock';
import { RingBook } from './rings';
import { ArrivalEvent, ClubEvent, RaceEvent, RingReplacedEvent, TimerEvent } from './types';
import { isTimerEvent, raceReport } from './results';

/**
 * The dispute this app closes: "whose loft cheats with time?"
 *
 * The protocol gives two hard facts about honest timers: the clock runs at the right
 * rate, and it is correct until the first power cut. Everything below is a check of
 * those facts against what each timer actually reported. A finding is evidence for
 * the judges, not a verdict: the app never changes results because of it.
 */

export type FindingKind =
  | 'wrong_before_power_cut' // a judge's check before any power_on shows the clock off
  | 'clock_rate_changed' // two checks in one segment disagree: the clock is not running at the right rate
  | 'time_goes_backwards' // corrected times go down while seq goes up
  | 'unverified_arrivals' // arrivals after a power cut with no clock_check yet
  | 'missing_seq' // gaps in seq: events never delivered (lost or withheld)
  | 'implausible_speed'; // faster than a pigeon can fly

export interface Finding {
  kind: FindingKind;
  detail: string;
}

export interface TimerAudit {
  timer_id: string;
  loft_id?: string; // inferred from the entered birds that come home to this timer
  power_cuts: number;
  clock_checks: { seq: number; offset_seconds: number; segment: number }[];
  findings: Finding[];
  verdict: 'clean' | 'check' | 'suspicious';
}

const TOLERANCE_MS = 1000; // clock readings are whole seconds
/** ~150 km/h. Racing pigeons average 80–110 km/h; sustained 150 is not credible without a strong tailwind. */
export const MAX_PLAUSIBLE_M_PER_MIN = 2500;

export function auditTimers(events: ClubEvent[]): TimerAudit[] {
  const timerEvents = events.filter(isTimerEvent);
  const clocks = buildClocks(timerEvents);
  const lofts = inferLofts(events);
  const speedFlags = implausibleSpeeds(events);

  return [...clocks.values()]
    .map((clock) => auditOne(clock, timerEvents, lofts.get(clock.timerId), speedFlags.get(clock.timerId) ?? []))
    .sort((a, b) => a.timer_id.localeCompare(b.timer_id));
}

function auditOne(clock: TimerClock, all: TimerEvent[], loft: string | undefined, speed: Finding[]): TimerAudit {
  const own = uniqueBySeq(all.filter((e) => e.timer_id === clock.timerId));
  const findings: Finding[] = [...speed];

  for (const seg of clock.segments) {
    const first = seg.checks[0];
    if (seg.index === 0 && first && Math.abs(first.offsetMs) > TOLERANCE_MS) {
      findings.push({
        kind: 'wrong_before_power_cut',
        detail: `check at seq ${first.seq}: clock off by ${fmt(first.offsetMs)} with no power cut before it`,
      });
    }
    for (const c of seg.checks.slice(1)) {
      if (first && Math.abs(c.offsetMs - first.offsetMs) > TOLERANCE_MS) {
        findings.push({
          kind: 'clock_rate_changed',
          detail: `segment ${seg.index}: check at seq ${c.seq} differs from seq ${first.seq} by ${fmt(c.offsetMs - first.offsetMs)}`,
        });
      }
    }
  }

  let prev: { seq: number; ms: number } | undefined;
  for (const e of own) {
    const t = clock.trueTime(e.seq, e.clock);
    if (!t.known) continue;
    if (prev && t.ms + TOLERANCE_MS < prev.ms) {
      findings.push({ kind: 'time_goes_backwards', detail: `seq ${e.seq} is ${fmt(prev.ms - t.ms)} earlier than seq ${prev.seq}` });
    }
    prev = { seq: e.seq, ms: t.ms };
  }

  const unverified = own.filter((e) => e.type === 'arrival' && !clock.trueTime(e.seq, e.clock).known).length;
  if (unverified > 0) {
    findings.push({ kind: 'unverified_arrivals', detail: `${unverified} arrival(s) after a power cut with no clock_check yet` });
  }

  const seqs = own.map((e) => e.seq);
  const missing = countGaps(seqs);
  if (missing > 0) findings.push({ kind: 'missing_seq', detail: `${missing} seq number(s) never received` });

  const hard = findings.some((f) => ['wrong_before_power_cut', 'clock_rate_changed', 'time_goes_backwards', 'implausible_speed'].includes(f.kind));
  return {
    timer_id: clock.timerId,
    loft_id: loft,
    power_cuts: clock.segments.length - 1,
    clock_checks: clock.segments.flatMap((s) =>
      s.checks.map((c) => ({ seq: c.seq, offset_seconds: Math.round(c.offsetMs / 1000), segment: s.index })),
    ),
    findings,
    verdict: hard ? 'suspicious' : findings.length ? 'check' : 'clean',
  };
}

/** Which loft a timer stands in: the loft of the entered birds that come home to it (most common). */
function inferLofts(events: ClubEvent[]): Map<string, string> {
  const rings = new RingBook(events.filter((e): e is RingReplacedEvent => e.type === 'ring_replaced'));
  const loftOfBird = new Map<string, string>();
  for (const r of events.filter((e): e is RaceEvent => e.type === 'race')) {
    for (const en of r.entries) loftOfBird.set(rings.birdKey(en.ring), en.loft_id);
  }
  const votes = new Map<string, Map<string, number>>();
  for (const a of events.filter((e): e is ArrivalEvent => e.type === 'arrival')) {
    const loft = loftOfBird.get(rings.birdKey(a.ring));
    if (!loft) continue;
    const v = votes.get(a.timer_id) ?? new Map<string, number>();
    v.set(loft, (v.get(loft) ?? 0) + 1);
    votes.set(a.timer_id, v);
  }
  return new Map([...votes].map(([t, v]) => [t, [...v].sort((a, b) => b[1] - a[1])[0][0]]));
}

function implausibleSpeeds(events: ClubEvent[]): Map<string, Finding[]> {
  const out = new Map<string, Finding[]>();
  const raceIds = [...new Set(events.filter((e): e is RaceEvent => e.type === 'race').map((r) => r.race_id))];
  for (const id of raceIds) {
    for (const b of raceReport(id, events)?.birds ?? []) {
      if (b.status !== 'arrived' || b.speed_m_per_min <= MAX_PLAUSIBLE_M_PER_MIN) continue;
      const list = out.get(b.timer_id) ?? [];
      list.push({ kind: 'implausible_speed', detail: `race ${id}: ${b.ring} at ${b.speed_m_per_min} m/min` });
      out.set(b.timer_id, list);
    }
  }
  return out;
}

function uniqueBySeq(evs: TimerEvent[]): TimerEvent[] {
  const m = new Map<number, TimerEvent>();
  for (const e of evs) if (!m.has(e.seq)) m.set(e.seq, e);
  return [...m.values()].sort((a, b) => a.seq - b.seq);
}

function countGaps(seqs: number[]): number {
  if (seqs.length === 0) return 0;
  const s = [...new Set(seqs)].sort((a, b) => a - b);
  return s[s.length - 1] - s[0] + 1 - s.length;
}

const fmt = (ms: number) => `${Math.round(ms / 1000)} s`;
