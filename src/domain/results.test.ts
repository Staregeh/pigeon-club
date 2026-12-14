import { describe, expect, it } from 'vitest';
import { raceReport } from './results';
import { ClubEvent } from './types';

const race = (over: Partial<Extract<ClubEvent, { type: 'race' }>> = {}): ClubEvent => ({
  type: 'race',
  race_id: 'R1',
  release_at: '2026-06-01T07:00:00Z',
  entries: [
    { ring: 'UA-1', loft_id: 'L1' },
    { ring: 'UA-2', loft_id: 'L2' },
  ],
  distances_m: { L1: 60000, L2: 90000 },
  ...over,
});
const arrival = (timer_id: string, seq: number, ring: string, clock: string): ClubEvent => ({
  type: 'arrival', timer_id, seq, race_id: 'R1', ring, clock,
});
const results = (events: ClubEvent[]) => raceReport('R1', events)!.results;

describe('results by protocol', () => {
  it('speed is distance over flight time in m/min, fastest first', () => {
    const r = results([
      race(),
      arrival('T1', 1, 'UA-1', '2026-06-01T08:00:00Z'), // 60 km in 60 min = 1000
      arrival('T2', 1, 'UA-2', '2026-06-01T08:00:00Z'), // 90 km in 60 min = 1500
    ]);
    expect(r).toEqual([
      { ring: 'UA-2', speed_m_per_min: 1500 },
      { ring: 'UA-1', speed_m_per_min: 1000 },
    ]);
  });

  it('rounds to 2 decimals', () => {
    const r = results([race(), arrival('T1', 1, 'UA-1', '2026-06-01T07:07:00Z')]); // 60000/7
    expect(r).toEqual([{ ring: 'UA-1', speed_m_per_min: 8571.43 }]);
  });

  it('duplicates and any order give the same result', () => {
    const evs = [race(), arrival('T1', 1, 'UA-1', '2026-06-01T08:00:00Z'), arrival('T2', 1, 'UA-2', '2026-06-01T08:30:00Z')];
    const expected = results(evs);
    expect(results([...evs].reverse())).toEqual(expected);
    expect(results([evs[1], evs[1], evs[2], evs[0], evs[2]])).toEqual(expected);
  });

  it('ignores entries before release and repeat entries; the first after release counts', () => {
    const r = results([
      race(),
      arrival('T1', 1, 'UA-1', '2026-06-01T06:30:00Z'), // before release
      arrival('T1', 2, 'UA-1', '2026-06-01T08:00:00Z'), // first after release
      arrival('T1', 3, 'UA-1', '2026-06-01T08:10:00Z'), // went out and back in
    ]);
    expect(r).toEqual([{ ring: 'UA-1', speed_m_per_min: 1000 }]);
  });

  it('ignores birds not in entries and arrivals tagged with another race', () => {
    const report = raceReport('R1', [
      race(),
      arrival('T1', 1, 'UA-99', '2026-06-01T07:30:00Z'),
      { type: 'arrival', timer_id: 'T1', seq: 2, race_id: 'R0', ring: 'UA-1', clock: '2026-06-01T07:40:00Z' },
    ])!;
    expect(report.results).toEqual([]);
    expect(report.unknown_rings).toEqual(['UA-99']);
  });

  it('a bird that never came home is not in results', () => {
    expect(results([race(), arrival('T1', 1, 'UA-1', '2026-06-01T08:00:00Z')]).map((r) => r.ring)).toEqual(['UA-1']);
  });

  it('unknown race returns undefined', () => {
    expect(raceReport('nope', [race()])).toBeUndefined();
  });
});

describe('clock after a power cut', () => {
  it('uses the offset from the clock_check of the same segment, even for arrivals before the check', () => {
    const r = results([
      race(),
      { type: 'power_on', timer_id: 'T1', seq: 1, clock: '2000-01-01T00:00:00Z' }, // reset clock
      arrival('T1', 2, 'UA-1', '2000-01-01T01:00:00Z'),
      { type: 'clock_check', timer_id: 'T1', seq: 3, clock: '2000-01-01T02:00:00Z', true_time: '2026-06-01T09:00:00Z' },
    ]);
    // offset = 2026-06-01T07:00 - 2000-01-01T00:00, so the arrival was at 08:00 true time
    expect(r).toEqual([{ ring: 'UA-1', speed_m_per_min: 1000 }]);
  });

  it('decides the segment by seq, not by clock value', () => {
    const r = results([
      race(),
      arrival('T1', 1, 'UA-1', '2026-06-01T06:50:00Z'), // before cut: true clock, before release
      { type: 'power_on', timer_id: 'T1', seq: 2, clock: '2026-06-01T00:00:00Z' }, // reset to midnight: clock now 07:00 behind... 
      arrival('T1', 3, 'UA-1', '2026-06-01T01:00:00Z'), // looks before release, really 08:00
      { type: 'clock_check', timer_id: 'T1', seq: 4, clock: '2026-06-01T02:00:00Z', true_time: '2026-06-01T09:00:00Z' },
    ]);
    expect(r).toEqual([{ ring: 'UA-1', speed_m_per_min: 1000 }]);
  });

  it('two power cuts: each segment uses its own check', () => {
    const r = results([
      race(),
      { type: 'power_on', timer_id: 'T1', seq: 1, clock: '2000-01-01T00:00:00Z' },
      { type: 'clock_check', timer_id: 'T1', seq: 2, clock: '2000-01-01T00:10:00Z', true_time: '2026-06-01T06:00:00Z' },
      { type: 'power_on', timer_id: 'T1', seq: 3, clock: '2010-01-01T00:00:00Z' },
      arrival('T1', 4, 'UA-1', '2010-01-01T00:30:00Z'),
      { type: 'clock_check', timer_id: 'T1', seq: 5, clock: '2010-01-01T01:00:00Z', true_time: '2026-06-01T08:30:00Z' },
    ]);
    expect(r).toEqual([{ ring: 'UA-1', speed_m_per_min: 1000 }]); // arrival true time 08:00
  });

  it('no clock_check yet: the bird is pending, not ranked with a wrong time', () => {
    const report = raceReport('R1', [
      race(),
      { type: 'power_on', timer_id: 'T1', seq: 1, clock: '2000-01-01T00:00:00Z' },
      arrival('T1', 2, 'UA-1', '2000-01-01T01:00:00Z'),
    ])!;
    expect(report.results).toEqual([]);
    expect(report.birds.find((b) => b.ring === 'UA-1')!.status).toBe('pending');
  });

  it('an unverified arrival known by seq to be before release does not block', () => {
    const r = results([
      race(),
      { type: 'power_on', timer_id: 'T1', seq: 1, clock: '2000-01-01T00:00:00Z' },
      arrival('T1', 2, 'UA-1', '2000-01-01T00:05:00Z'), // unknown time...
      { type: 'arrival', timer_id: 'T1', seq: 3, race_id: 'R1', ring: 'UA-2', clock: '2000-01-01T00:06:00Z' },
      // ...but this check says seq 3 happened at 06:00 true, so seq 2 was before release too
      { type: 'clock_check', timer_id: 'T1', seq: 4, clock: '2000-01-01T00:06:00Z', true_time: '2026-06-01T06:00:00Z' },
      arrival('T1', 5, 'UA-1', '2000-01-01T02:06:00Z'), // 08:00 true
    ]);
    expect(r).toEqual([{ ring: 'UA-1', speed_m_per_min: 1000 }]);
  });
});

describe('lost rings', () => {
  it('maps a new ring back to the entry ring', () => {
    const r = results([
      race(),
      { type: 'ring_replaced', old_ring: 'UA-1', new_ring: 'UA-1B' },
      arrival('T1', 1, 'UA-1B', '2026-06-01T08:00:00Z'),
    ]);
    expect(r).toEqual([{ ring: 'UA-1', speed_m_per_min: 1000 }]);
  });

  it('follows chains, and works when the replacement arrives after the arrivals', () => {
    const r = results([
      race(),
      arrival('T1', 1, 'UA-1C', '2026-06-01T08:00:00Z'),
      { type: 'ring_replaced', old_ring: 'UA-1B', new_ring: 'UA-1C' },
      { type: 'ring_replaced', old_ring: 'UA-1', new_ring: 'UA-1B' },
    ]);
    expect(r).toEqual([{ ring: 'UA-1', speed_m_per_min: 1000 }]);
  });

  it('a forgotten replacement shows up as an unknown ring, not as a result', () => {
    const report = raceReport('R1', [race(), arrival('T1', 1, 'UA-1B', '2026-06-01T08:00:00Z')])!;
    expect(report.results).toEqual([]);
    expect(report.unknown_rings).toEqual(['UA-1B']);
  });
});
