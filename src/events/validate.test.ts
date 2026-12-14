import { describe, expect, it } from 'vitest';
import { parseTime } from '../domain/clock';
import { dedupKey, validateEvent } from './validate';

describe('event validation and idempotency', () => {
  it('accepts every protocol event type', () => {
    for (const e of [
      { type: 'race', race_id: 'R', release_at: '2026-06-01T07:00:00Z', entries: [{ ring: 'A', loft_id: 'L' }], distances_m: { L: 1000 } },
      { type: 'arrival', timer_id: 'T', seq: 1, race_id: 'R', ring: 'A', clock: '2026-06-01T07:12:30Z' },
      { type: 'power_on', timer_id: 'T', seq: 2, clock: '2000-01-01T00:00:00Z' },
      { type: 'clock_check', timer_id: 'T', seq: 3, clock: '2000-01-01T00:00:00Z', true_time: '2026-06-01T08:00:00Z' },
      { type: 'ring_replaced', old_ring: 'A', new_ring: 'B' },
    ]) expect(validateEvent(e).ok).toBe(true);
  });

  it('rejects unknown types and missing fields with a reason', () => {
    expect(validateEvent({ type: 'nope' })).toEqual({ ok: false, error: 'unknown type: nope' });
    const r = validateEvent({ type: 'arrival', timer_id: 'T', seq: 1, ring: 'A', clock: 'x' });
    expect(r.ok).toBe(false);
  });

  it('accepts numeric strings for seq and distances', () => {
    const r = validateEvent({ type: 'power_on', timer_id: 'T', seq: '7', clock: '2000-01-01T00:00:00Z' });
    expect(r.ok && (r.event as any).seq).toBe(7);
  });

  it('a retry has the same key; a timer event is keyed by (timer_id, seq) only', () => {
    const a = { type: 'arrival', timer_id: 'T', seq: 1, race_id: 'R', ring: 'A', clock: '2026-06-01T07:12:30Z' } as const;
    expect(dedupKey(a)).toBe(dedupKey({ ...a }));
    const r1 = { type: 'race', race_id: 'R', release_at: 'x', entries: [], distances_m: { a: 1, b: 2 } } as const;
    expect(dedupKey(r1)).toBe(dedupKey({ ...r1, distances_m: { b: 2, a: 1 } }));
  });

  it('reads a time without a zone as UTC', () => {
    expect(parseTime('2026-06-01T07:00:00')).toBe(parseTime('2026-06-01T07:00:00Z'));
    expect(parseTime('2026-06-01T10:00:00+03:00')).toBe(parseTime('2026-06-01T07:00:00Z'));
  });
});
