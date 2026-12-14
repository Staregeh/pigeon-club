import { parseTime } from '../domain/clock';
import { ClubEvent } from '../domain/types';

/** Shape check at the door. Bad events get a 400 so the sender sees the problem; good ones are stored as sent. */
export function validateEvent(body: unknown): { ok: true; event: ClubEvent } | { ok: false; error: string } {
  if (!body || typeof body !== 'object') return fail('body must be a JSON object');
  const e = body as Record<string, unknown>;
  const str = (k: string) => typeof e[k] === 'string' && (e[k] as string).length > 0;
  const time = (k: string) => str(k) && parses(e[k] as string);
  // Be strict about meaning, lenient about form: "7" is accepted as seq 7 and stored as a number.
  if (typeof e.seq === 'string' && /^\d+$/.test(e.seq)) e.seq = Number(e.seq);
  if (e.distances_m && typeof e.distances_m === 'object') {
    for (const [k, v] of Object.entries(e.distances_m as Record<string, unknown>)) {
      if (typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v))) (e.distances_m as Record<string, unknown>)[k] = Number(v);
    }
  }
  const int = (k: string) => Number.isInteger(e[k]);
  const need = (cond: boolean, what: string) => (cond ? undefined : what);

  let problems: (string | undefined)[];
  switch (e.type) {
    case 'race':
      problems = [
        need(str('race_id'), 'race_id'),
        need(time('release_at'), 'release_at (ISO 8601)'),
        need(Array.isArray(e.entries) && (e.entries as unknown[]).every(isEntry), 'entries [{ring, loft_id}]'),
        need(isDistances(e.distances_m), 'distances_m {loft_id: metres}'),
      ];
      break;
    case 'arrival':
      problems = [need(str('timer_id'), 'timer_id'), need(int('seq'), 'seq'), need(str('race_id'), 'race_id'), need(str('ring'), 'ring'), need(time('clock'), 'clock')];
      break;
    case 'power_on':
      problems = [need(str('timer_id'), 'timer_id'), need(int('seq'), 'seq'), need(time('clock'), 'clock')];
      break;
    case 'clock_check':
      problems = [need(str('timer_id'), 'timer_id'), need(int('seq'), 'seq'), need(time('clock'), 'clock'), need(time('true_time'), 'true_time')];
      break;
    case 'ring_replaced':
      problems = [need(str('old_ring'), 'old_ring'), need(str('new_ring'), 'new_ring')];
      break;
    default:
      return fail(`unknown type: ${String(e.type)}`);
  }
  const missing = problems.filter(Boolean);
  return missing.length ? fail(`${e.type}: missing or invalid ${missing.join(', ')}`) : { ok: true, event: e as unknown as ClubEvent };
}

const parses = (t: string) => {
  try {
    parseTime(t);
    return true;
  } catch {
    return false;
  }
};
const fail = (error: string) => ({ ok: false as const, error });
const isEntry = (x: unknown) =>
  !!x && typeof x === 'object' && typeof (x as any).ring === 'string' && typeof (x as any).loft_id === 'string';
const isDistances = (x: unknown) =>
  !!x && typeof x === 'object' && !Array.isArray(x) && Object.values(x as object).every((v) => typeof v === 'number' && v > 0);

/**
 * Idempotency key. Timer events: (timer_id, seq) is unique by protocol. Others have no id,
 * so the content is the key: an exact retry is a duplicate, a changed race is a new version.
 */
export function dedupKey(e: ClubEvent): string {
  switch (e.type) {
    case 'arrival':
    case 'power_on':
    case 'clock_check':
      return `timer:${e.timer_id}:${e.seq}`;
    case 'ring_replaced':
      return `ring:${e.old_ring}>${e.new_ring}`;
    case 'race':
      return `race:${e.race_id}:${stableJson(e)}`;
  }
}

function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stableJson((v as any)[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
}
