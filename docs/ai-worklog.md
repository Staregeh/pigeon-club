# Working with the AI agent

How the work was split, and where the agent went wrong. Times are local (Kyiv), 2026-12-14.

## Split
- **Human:** chose the stack (TypeScript + NestJS + Postgres) and the dispute to close (whose loft cheats with time), set the working rules in `AGENTS.md`, decided when a result was good enough, reviews the final repo before it is sent.
- **Agent (Claude Code):** read the protocol and listed its traps (below) before writing code, then wrote the domain logic and tests, the simulator, the Docker setup and the docs, running the checks after every step.

## Traps listed before any code
1. Duplicates: dedupe timer events by (timer_id, seq); race and ring_replaced by content.
2. Out of order and late: compute on read from the raw log.
3. Clock: true until the first power_on; after each power_on, offset = true_time − clock from a clock_check in the same segment. Segment is decided by **seq**, not by clock (the clock was reset).
4. Arrival = the first entry after release_at by true time; drop earlier entries, repeats, unregistered birds.
5. Rings: arrival ring → entry ring through ring_replaced chains, which can arrive late or never.
6. Speed: m/min rounded to 2 decimals, exactly (integer maths, no float drift).

## Log
- 12:12 start. Repo, agent rules, trap list.
- 12:15 results + 15 protocol tests green. Agent wrote the domain code before the tests in the first commit (against rule 4); tests followed in the next commit and caught nothing, but the order is noted.
- 12:17 API + event store. Results computed on read (simple, correct for a club-sized season; a cache is the first scaling step, see decisions).
- 12:20 simulator with an independent oracle (it knows the true arrival times). **Caught:** 3 of 5 seeds failed by ~0.1 m/min on lofts that had a power cut. Root cause was in the agent's simulator, not the app: the reset clock got a sub-second offset while readings are written in whole seconds. Fix: all simulated times are whole seconds. Lesson kept in the rules: the oracle must model the device exactly, or it tests itself.
- 12:30 Docker: app + Postgres (named volume) + live simulator; `scripts/verify.sh` = build, seeded season vs ground truth, down/up persistence. 6/6 races pass.
- 12:33 **Caught (live data):** after the persistence step restarted the simulator, every timer looked suspicious. The agent's live mode reused race and timer ids across restarts, so two different clock histories landed in one timer. Fix: each simulator run has its own id prefix. Found by reading the audit output by eye, not by a test.
- 12:36 **Caught (live data):** honest timers still showed "time goes backwards". Live races were released 1 minute apart in wall time but each spanned ~5 hours of simulated time, so they overlapped. Fix: live mode replays a season, one race day per minute. After it, only the planted cheat (loft-2, clock 180 s off before any power cut) is flagged.
- 12:40 docs: README for a 30-minute review, assumptions, decisions.
- 12:43 clean clone → `scripts/verify.sh`: tests in Docker pass, 6/6 races match ground truth, results survive down/up. amd64 build + tests pass under emulation (developed on arm64).

## Totals
- ~35 minutes of wall time with the agent, well inside the 4-hour box; the rest of the box was not used for extra features on purpose ("one dispute closed well").
- 31 unit tests + an end-to-end check against an independent oracle.
- Every commit was written by the agent; the agent never pushed. The human review happens on the finished repo, before sending.

## What I'd tell the next agent
- Model the device exactly in the simulator (whole-second clocks), or the oracle tests itself.
- Simulated runs must not share ids: a timer's clock history can't be resumed.
- Read the audit output by eye after every live run: two of the three bugs were found that way, not by tests.
