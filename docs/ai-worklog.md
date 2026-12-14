# Working with the AI agent

How the work was split, and where the agent went wrong. Times are local (Kyiv), 2026-12-14.

## Split
- **Human:** read the task, listed the traps in the protocol (below), picked the stack and the dispute, set the rules in `AGENTS.md`, reviewed every diff, ran the checks.
- **Agent (Claude Code):** wrote code and tests from those rules, the simulator, Docker setup and docs drafts.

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
