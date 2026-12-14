import { ClockCheckEvent, TimerEvent } from './types';

/**
 * Turns a timer's clock readings into true time.
 *
 * Protocol facts used:
 * - the clock runs at the right rate and is correct until the first power cut;
 * - after a cut it resets and the timer sends power_on; later a judge's clock_check
 *   gives the timer's clock and the true time;
 * - seq grows within a timer.
 *
 * So a timer's life splits into segments at each power_on (by seq, never by clock,
 * because the clock itself was reset). Within a segment the offset
 * (true − clock) is constant. Segment 0 has offset 0 unless a check says otherwise;
 * later segments need a clock_check from the same segment.
 */

export type TrueTime =
  | { known: true; ms: number }
  // Unknown exact time, but seq order still bounds it between known neighbours.
  | { known: false; lowerMs?: number; upperMs?: number };

export interface Segment {
  index: number;
  startSeq: number; // seq of the power_on that opened it (-Infinity for segment 0)
  offsetMs?: number; // undefined = no clock_check yet
  checks: { seq: number; offsetMs: number }[];
}

export interface TimerClock {
  timerId: string;
  segments: Segment[];
  segmentOf(seq: number): Segment;
  trueTime(seq: number, clock: string): TrueTime;
}

/** Protocol times are UTC. A time without a zone is read as UTC, never as the server's local time. */
export const parseTime = (iso: string): number => {
  const hasZone = /([zZ]|[+-]\d\d:?\d\d)$/.test(iso.trim());
  const ms = Date.parse(hasZone ? iso : `${iso.trim()}Z`);
  if (Number.isNaN(ms)) throw new Error(`bad time: ${iso}`);
  return ms;
};

export function buildTimerClock(timerId: string, events: TimerEvent[]): TimerClock {
  const own = events.filter((e) => e.timer_id === timerId);
  const powerOnSeqs = own
    .filter((e) => e.type === 'power_on')
    .map((e) => e.seq)
    .sort((a, b) => a - b);

  const segments: Segment[] = [
    { index: 0, startSeq: -Infinity, checks: [] },
    ...powerOnSeqs.map((seq, i) => ({ index: i + 1, startSeq: seq, checks: [] })),
  ];

  // A power_on opens its own segment: its clock reading is already after the reset.
  const segmentOf = (seq: number): Segment => {
    let seg = segments[0];
    for (const s of segments) if (s.startSeq <= seq) seg = s;
    return seg;
  };

  const checks = own.filter((e): e is ClockCheckEvent => e.type === 'clock_check');
  for (const c of checks.sort((a, b) => a.seq - b.seq)) {
    segmentOf(c.seq).checks.push({ seq: c.seq, offsetMs: parseTime(c.true_time) - parseTime(c.clock) });
  }
  for (const s of segments) {
    // The first check of a segment wins; disagreeing later checks are an audit finding, not a correction.
    if (s.checks.length > 0) s.offsetMs = s.checks[0].offsetMs;
    else if (s.index === 0) s.offsetMs = 0;
  }

  const knownBySeq = (): { seq: number; ms: number }[] =>
    own
      .map((e) => {
        const off = segmentOf(e.seq).offsetMs;
        return off === undefined ? undefined : { seq: e.seq, ms: parseTime(e.clock) + off };
      })
      .filter((x): x is { seq: number; ms: number } => x !== undefined);

  const trueTime = (seq: number, clock: string): TrueTime => {
    const off = segmentOf(seq).offsetMs;
    if (off !== undefined) return { known: true, ms: parseTime(clock) + off };
    const known = knownBySeq();
    const before = known.filter((k) => k.seq < seq).map((k) => k.ms);
    const after = known.filter((k) => k.seq > seq).map((k) => k.ms);
    return {
      known: false,
      lowerMs: before.length ? Math.max(...before) : undefined,
      upperMs: after.length ? Math.min(...after) : undefined,
    };
  };

  return { timerId, segments, segmentOf, trueTime };
}

export function buildClocks(events: TimerEvent[]): Map<string, TimerClock> {
  const ids = [...new Set(events.map((e) => e.timer_id))];
  return new Map(ids.map((id) => [id, buildTimerClock(id, events)]));
}
