# Instructions for AI agents

This repo was built with an AI coding agent (Claude Code) directed by a human. These are the rules the agent worked under. They also apply to any agent continuing the work.

## What this is
A pigeon-racing club app: timers POST events, the app returns race results. The protocol is in `docs/task.md` and is the contract: the reviewers replay their own fault scenario and compare results.

## Rules
1. **The protocol is the contract.** Never change field names, endpoints or the results shape. If something is unclear, decide, and write the assumption in `docs/assumptions.md` (the client answers no questions).
2. **Correctness lives in `src/domain/`, as pure functions.** No I/O there. Every rule from the protocol has a test in `src/domain/*.test.ts` named after the rule.
3. **Results are computed on read from the raw event log.** Don't store derived state: events arrive late, out of order and twice.
4. **Test first for domain rules:** write the failing case from the protocol, then the code.
5. **One gate for everyone:** `npm run check` (types + unit tests) before every commit; `scripts/verify.sh` (docker end to end, persistence across down/up) before calling a task done.
6. **Small commits**, one idea each, message says why. Never squash.
7. **Decisions** go in `docs/decisions.md` (what, why, what we gave up). **What the agent got wrong** and how it was caught goes in `docs/ai-worklog.md`.
8. No cloud services, API keys or paid images. Every image must be multi-arch (amd64 + arm64).
9. Time box is 4 hours. When it runs out, stop and write what's missing in the README.

## Map
- `src/domain/` — results, clock correction, ring resolution, timer audit (pure)
- `src/events/` — HTTP API (NestJS) and Postgres event store
- `src/simulator/` — timer simulator: generates a season with faults and sends events
- `scripts/verify.sh` — end-to-end check against docker compose
