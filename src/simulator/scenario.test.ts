import { describe, expect, it } from 'vitest';
import { auditTimers } from '../domain/audit';
import { raceReport } from '../domain/results';
import { ClubEvent } from '../domain/types';
import { Season } from './scenario';

/** The simulator's ground truth vs the app's domain logic, without HTTP or a database. */
describe('simulated season with faults', () => {
  const build = (seed: number) => {
    const season = new Season({ seed, prefix: '', seqBase: 0, releaseAt: (k) => new Date(Date.UTC(2026, 5, 6 + 7 * k, 7)) });
    return Array.from({ length: 8 }, () => season.nextRace());
  };

  for (const seed of [1, 2, 3, 42, 1234]) {
    it(`seed ${seed}: results match the ground truth, events fully shuffled`, () => {
      const races = build(seed);
      const events: ClubEvent[] = shuffle(races.flatMap((r) => r.events), seed);
      for (const r of races) {
        expect(raceReport(r.raceId, events)!.results).toEqual(r.expected);
      }
    });
  }

  it('the cheating loft is caught, honest lofts are not', () => {
    const events = build(7).flatMap((r) => r.events);
    const audit = auditTimers(events);
    const suspicious = audit.filter((a) => a.verdict === 'suspicious').map((a) => a.timer_id);
    expect(suspicious).toEqual(['timer-2']);
    expect(audit.find((a) => a.timer_id === 'timer-2')!.loft_id).toBe('loft-2');
  });
});

function shuffle<T>(xs: T[], seed: number): T[] {
  const a = [...xs];
  let x = seed;
  const r = () => ((x = (x * 48271) % 2147483647) / 2147483647);
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
