import { describe, expect, it } from 'vitest';
import { auditTimers } from './audit';
import { ClubEvent } from './types';

const race: ClubEvent = {
  type: 'race', race_id: 'R1', release_at: '2026-06-01T07:00:00Z',
  entries: [{ ring: 'UA-1', loft_id: 'L1' }], distances_m: { L1: 60000 },
};
const kinds = (events: ClubEvent[], timer = 'T1') =>
  auditTimers(events).find((a) => a.timer_id === timer)!.findings.map((f) => f.kind);

describe('timer audit: whose loft cheats with time', () => {
  it('an honest timer is clean and its loft is inferred', () => {
    const a = auditTimers([race, { type: 'arrival', timer_id: 'T1', seq: 1, race_id: 'R1', ring: 'UA-1', clock: '2026-06-01T08:00:00Z' }]);
    expect(a[0]).toMatchObject({ timer_id: 'T1', loft_id: 'L1', verdict: 'clean', findings: [] });
  });

  it('flags a clock that is off before any power cut', () => {
    expect(kinds([race, { type: 'clock_check', timer_id: 'T1', seq: 1, clock: '2026-06-01T08:10:00Z', true_time: '2026-06-01T08:00:00Z' }]))
      .toContain('wrong_before_power_cut');
  });

  it('flags two checks in one segment that disagree (clock rate changed)', () => {
    expect(kinds([
      race,
      { type: 'power_on', timer_id: 'T1', seq: 1, clock: '2000-01-01T00:00:00Z' },
      { type: 'clock_check', timer_id: 'T1', seq: 2, clock: '2000-01-01T01:00:00Z', true_time: '2026-06-01T08:00:00Z' },
      { type: 'clock_check', timer_id: 'T1', seq: 3, clock: '2000-01-01T02:00:00Z', true_time: '2026-06-01T08:50:00Z' },
    ])).toContain('clock_rate_changed');
  });

  it('flags arrivals still waiting for a clock check, and missing seq numbers', () => {
    expect(kinds([
      race,
      { type: 'power_on', timer_id: 'T1', seq: 1, clock: '2000-01-01T00:00:00Z' },
      { type: 'arrival', timer_id: 'T1', seq: 4, race_id: 'R1', ring: 'UA-1', clock: '2000-01-01T01:00:00Z' },
    ])).toEqual(['unverified_arrivals', 'missing_seq']);
  });

  it('flags impossible speeds', () => {
    expect(kinds([race, { type: 'arrival', timer_id: 'T1', seq: 1, race_id: 'R1', ring: 'UA-1', clock: '2026-06-01T07:10:00Z' }]))
      .toContain('implausible_speed'); // 60 km in 10 min
  });
});
