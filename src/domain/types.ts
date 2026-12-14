// Event shapes exactly as in the protocol (docs/task.md). Times are ISO 8601 UTC strings.

export interface Entry {
  ring: string;
  loft_id: string;
}

export interface RaceEvent {
  type: 'race';
  race_id: string;
  release_at: string;
  entries: Entry[];
  distances_m: Record<string, number>;
}

export interface ArrivalEvent {
  type: 'arrival';
  timer_id: string;
  seq: number;
  race_id: string;
  ring: string;
  clock: string;
}

export interface PowerOnEvent {
  type: 'power_on';
  timer_id: string;
  seq: number;
  clock: string;
}

export interface ClockCheckEvent {
  type: 'clock_check';
  timer_id: string;
  seq: number;
  clock: string;
  true_time: string;
}

export interface RingReplacedEvent {
  type: 'ring_replaced';
  old_ring: string;
  new_ring: string;
}

export type TimerEvent = ArrivalEvent | PowerOnEvent | ClockCheckEvent;
export type ClubEvent = RaceEvent | TimerEvent | RingReplacedEvent;

export interface ResultRow {
  ring: string;
  speed_m_per_min: number;
}
