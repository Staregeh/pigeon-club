# Decisions

## Stack: TypeScript, NestJS, PostgreSQL
What I use at work. NestJS gives a team a known structure (modules, DI, controllers) to grow into; for this size it is one module. PostgreSQL: one append-only table with a unique dedup key does idempotency in the database, `JSONB` keeps events exactly as sent. No ORM: one table, three queries, plain SQL is clearer.

## Store raw events, compute on read
Events arrive late, twice and out of order; a `clock_check` hours later changes arrival times retroactively, so does a late `ring_replaced`. Any stored result would need re-computing on those events anyway. Computing from the log on every read makes order irrelevant by construction.
**Cost:** each request reads all events: fine for a club season (thousands of events). **Next step if it grows:** cache per race, invalidated by the events that touch it (race, its arrivals, those timers' clock events, ring events).

## Correctness in pure functions
`src/domain/` has no I/O. Every protocol rule is a named unit test (`results.test.ts`); the HTTP layer only validates and stores.

## Don't guess: pending instead of a wrong winner
An arrival whose time can't be verified yet (power cut, no check) could be the bird's first arrival. Ranking it with a guess could give the trophy to the wrong bird; leaving it out is honest and fixes itself when the check arrives. `/races/{id}/report` shows why each bird is or isn't ranked.

## The dispute closed: whose loft cheats with time
Chosen because it follows from the same clock model the results need, and because it's the dispute that can change a result. `GET /timers/audit` tests each timer against what an honest timer must do:
- right time before the first power cut (`wrong_before_power_cut`)
- right rate: checks in one segment agree (`clock_rate_changed`)
- true time never goes backwards with seq (`time_goes_backwards`)
- no withheld events (`missing_seq`), no unverified arrivals left (`unverified_arrivals`)
- no impossible speeds (`implausible_speed`)
It gives evidence and a verdict (`clean` / `check` / `suspicious`), and never changes results: judges decide.

## Simulator with its own ground truth
The simulator generates true flight times first, then what timers would report (reset clocks, cheat, lost rings, retries, shuffle). Its `verify` mode compares the app's results to that truth, so the test doesn't reuse the app's logic. It found three of its own bugs during the work (see `ai-worklog.md`).

## Not done (and why)
- **UI:** not judged; the JSON endpoints are the interface. A page over `/races` and `/timers/audit` would be next.
- **Other disputes** (most reliable bird, weather): `report` per race already has arrived / not arrived per bird, so reliability is a small aggregation; weather has no data in the protocol.
- **Auth, rate limits:** club-internal, out of scope for the time box.
