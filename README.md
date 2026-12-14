# Pigeon club

Timers in every loft send events; the app turns them into race results the club can trust, and answers one of the club's disputes: **whose loft cheats with time**.

Built in a 4-hour time box with an AI coding agent (Claude Code). How the work was split and where the agent went wrong: [`docs/ai-worklog.md`](docs/ai-worklog.md). Rules the agent worked under: [`AGENTS.md`](AGENTS.md).

## Run it (only Docker needed)

```bash
docker compose up --build        # app on :3000, Postgres, and a live timer simulator
```

The simulator starts a new race every minute and sends its events with faults (power cuts, retries, shuffled and late delivery, lost rings, one cheating loft). After a minute or two:

```bash
curl localhost:3000/races                              # races so far
curl localhost:3000/races/<race_id>/results            # the protocol answer
curl localhost:3000/races/<race_id>/report             # every bird: arrived / pending (why) / not arrived
curl localhost:3000/timers/audit                       # the dispute: which timer's time can't be trusted
```

Data lives in a named volume: `docker compose down` + `up` keeps it (`down -v` wipes it).

## Check it

```bash
./scripts/verify.sh
```
1. types and all unit tests, inside Docker (`docker build --target test .`)
2. starts the stack, sends a seeded season of 6 races, fully shuffled with every fault, and compares the results with the simulator's own ground truth
3. `docker compose down` + `up`, and checks the same results are still there

With Node 22: `npm ci && npm run check` runs types + tests locally (31 tests, < 1 s).

## API

| | |
|---|---|
| `POST /events` | one event per request, any type from the protocol. `200 {accepted, duplicate}`; a retry is a `200` with `duplicate: true`; a malformed event is a `400` with the reason |
| `GET /races/{id}/results` | `[{"ring", "speed_m_per_min"}]`, entered birds that arrived, fastest first (`404` for an unknown race) |
| `GET /races/{id}/report` | per bird status and reason, plus `unknown_rings` (arrivals that match no entry, e.g. a forgotten `ring_replaced`) |
| `GET /races` | races with release time |
| `GET /timers/audit` | per timer: inferred loft, power cuts, clock checks with offsets, findings, verdict |

## How results are computed

All events are stored as received (deduplicated) and results are computed from the whole log on each read, so order and lateness don't matter. For each entered bird:
1. **Ring:** arrivals with its entry ring, or any ring linked to it by `ring_replaced` (chains, late reports).
2. **True time:** a timer's life is split into segments at each `power_on`, **by seq** (the clock was reset, seq wasn't). Segment 0 is on true time; each later segment gets its offset from a `clock_check` in the same segment.
3. **First arrival after release** decides. If an arrival with no verified time yet could be the first, the bird is **pending** rather than ranked with a guess.
4. **Speed** = distance of the bird's loft / flight minutes, rounded half-up to 2 decimals with integer maths.

Every gap in the task and what I decided: [`docs/assumptions.md`](docs/assumptions.md). Why this design and what it costs: [`docs/decisions.md`](docs/decisions.md).

## Layout

```
src/domain/      pure logic + tests: clock.ts, rings.ts, speed.ts, results.ts, audit.ts
src/events/      NestJS controller, validation, Postgres event store
src/simulator/   timer simulator (live / verify) with a ground-truth oracle
scripts/verify.sh  end-to-end check
docs/            task as received, assumptions, decisions, AI worklog
```

## What's missing
- A small web page over the endpoints (the UI isn't judged, JSON comes first).
- Other disputes: most reliable bird (a season aggregation over `report`), weather (no data in the protocol).
- Results are recomputed on every read; fine for a club season, a per-race cache is the next step.
