import { buildClocks, parseTime, TimerClock, TrueTime } from './clock';
import { RingBook } from './rings';
import { speedMPerMin } from './speed';
import { ArrivalEvent, ClubEvent, RaceEvent, ResultRow, RingReplacedEvent, TimerEvent } from './types';

export type BirdStatus =
  | { ring: string; status: 'arrived'; speed_m_per_min: number; arrived_at: string; timer_id: string }
  | { ring: string; status: 'pending'; reason: string }
  | { ring: string; status: 'not_arrived' };

export interface RaceReport {
  race_id: string;
  results: ResultRow[];
  birds: BirdStatus[];
  /** Arrivals tagged with this race whose ring matches no entry (forgotten ring_replaced, or not entered). */
  unknown_rings: string[];
}

interface Located {
  arrival: ArrivalEvent;
  time: TrueTime;
}

/**
 * Race results from the raw event log. Pure: same events in any order, with any
 * duplicates, give the same answer.
 */
export function raceReport(raceId: string, events: ClubEvent[]): RaceReport | undefined {
  const race = latestRace(raceId, events);
  if (!race) return undefined;

  const timerEvents = events.filter(isTimerEvent);
  const clocks = buildClocks(timerEvents);
  const rings = new RingBook(events.filter((e): e is RingReplacedEvent => e.type === 'ring_replaced'));
  const releaseMs = parseTime(race.release_at);

  const arrivals = timerEvents.filter(
    (e): e is ArrivalEvent => e.type === 'arrival' && e.race_id === raceId,
  );

  const birds: BirdStatus[] = race.entries.map((entry) => {
    const own: Located[] = arrivals
      .filter((a) => rings.sameBird(a.ring, entry.ring))
      .map((a) => ({ arrival: a, time: clockOf(clocks, a.timer_id).trueTime(a.seq, a.clock) }));
    const distance = race.distances_m[entry.loft_id];
    return judge(entry.ring, own, releaseMs, distance);
  });

  const entryKeys = new Set(race.entries.map((e) => rings.birdKey(e.ring)));
  const unknown_rings = [...new Set(arrivals.map((a) => a.ring))]
    .filter((r) => !entryKeys.has(rings.birdKey(r)))
    .sort();

  const results = birds
    .filter((b): b is Extract<BirdStatus, { status: 'arrived' }> => b.status === 'arrived')
    .sort(
      (a, b) =>
        b.speed_m_per_min - a.speed_m_per_min ||
        parseTime(a.arrived_at) - parseTime(b.arrived_at) ||
        a.ring.localeCompare(b.ring),
    )
    .map((b) => ({ ring: b.ring, speed_m_per_min: b.speed_m_per_min }));

  return { race_id: raceId, results, birds, unknown_rings };
}

/** The first arrival after release decides. If an arrival with an unknown time could be that first one, we wait. */
function judge(ring: string, own: Located[], releaseMs: number, distance: number | undefined): BirdStatus {
  const knownAfter = own
    .filter((l): l is Located & { time: { known: true; ms: number } } => l.time.known && l.time.ms > releaseMs)
    .sort((a, b) => a.time.ms - b.time.ms);
  const first = knownAfter[0];

  const blocking = own.filter((l) => {
    if (l.time.known) return false;
    const mayBeAfterRelease = l.time.upperMs === undefined || l.time.upperMs > releaseMs;
    if (!mayBeAfterRelease) return false;
    if (!first) return true;
    const mayBeEarlier =
      l.arrival.timer_id === first.arrival.timer_id
        ? l.arrival.seq < first.arrival.seq
        : l.time.lowerMs === undefined || l.time.lowerMs < first.time.ms;
    return mayBeEarlier;
  });

  if (blocking.length > 0) {
    return { ring, status: 'pending', reason: 'arrival time not verified yet: power cut without a clock_check' };
  }
  if (!first) return { ring, status: 'not_arrived' };
  if (distance === undefined) return { ring, status: 'pending', reason: 'no distance for this loft' };

  return {
    ring,
    status: 'arrived',
    speed_m_per_min: speedMPerMin(distance, first.time.ms - releaseMs),
    arrived_at: new Date(first.time.ms).toISOString(),
    timer_id: first.arrival.timer_id,
  };
}

/** A race can be re-sent (retries); if its content changed, the last one received wins. */
function latestRace(raceId: string, events: ClubEvent[]): RaceEvent | undefined {
  const races = events.filter((e): e is RaceEvent => e.type === 'race' && e.race_id === raceId);
  return races[races.length - 1];
}

function clockOf(clocks: Map<string, TimerClock>, id: string): TimerClock {
  const c = clocks.get(id);
  if (!c) throw new Error(`no clock for timer ${id}`);
  return c;
}

export const isTimerEvent = (e: ClubEvent): e is TimerEvent =>
  e.type === 'arrival' || e.type === 'power_on' || e.type === 'clock_check';
