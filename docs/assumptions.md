# Assumptions

The client answers no questions, so these are my calls. Each one is in the code and, where it affects results, in a test.

| # | Gap in the task | Decision | Why |
|---|---|---|---|
| 1 | Which loft a timer stands in is never sent | Distance comes from the **bird's entry** (`loft_id` → `distances_m`). An arrival on any timer counts | The bird flies home; the entry is the only link to a loft the protocol gives. The audit infers timer → loft from the birds that come home to it |
| 2 | Which arrivals belong to a race | `arrival.race_id` must match | The timer sends it; birds also come and go between races |
| 3 | "After release" | strictly after `release_at` | Flight time 0 makes speed infinite |
| 4 | Clock before the first power cut | offset 0, unless a judge's `clock_check` in that segment says otherwise; then the check wins | A judge's check is the ground truth. A non-zero check before any cut is also an audit finding |
| 5 | Several `clock_check`s in one segment | the first by seq is used | Honest clocks agree; disagreement is reported by the audit, not silently averaged |
| 6 | Arrival after a power cut, no `clock_check` yet | the bird is **pending**: not in `/results`, shown with a reason in `/report`. It appears once the check arrives | A guessed time could crown the wrong winner. Seq order is still used: if a later known event proves the arrival was before release, it doesn't block |
| 7 | Segments | split by `power_on` **seq**, not by clock | The clock itself was reset; seq is the only reliable order |
| 8 | A race sent twice with different content | the last one received wins | Treated as the club correcting the entry list |
| 9 | Ring replacements | rings linked in both directions, chains allowed, applied whenever they arrive | Rings are unique, so linked rings are one bird |
| 10 | Owner never sends `ring_replaced` | the bird can't be matched; its ring is listed in `report.unknown_rings` | No data to match on; showing it lets a judge fix it by sending the event later |
| 11 | Loft missing from `distances_m` | bird is pending (reason given) | No distance, no speed |
| 12 | Rounding | half-up to 2 decimals, exact integer maths | Float maths turns 1234.565 into 1234.56 |
| 13 | Equal speeds | earlier true arrival first, then ring | Stable and explainable |
| 14 | Duplicates | timer events by `(timer_id, seq)` (first wins); race and ring events by content | The protocol makes `(timer_id, seq)` unique; other events have no id |
| 15 | Invalid event | `400` with the reason, not stored. Numeric strings are accepted as numbers | Strict on meaning, lenient on form: a rejected event is a lost event |
| 16 | Time without a zone | read as UTC | The protocol says UTC; never the server's local time |
| 17 | Unknown race | `404` | Not an empty list, so a typo isn't read as "nobody flew" |
| 18 | Implausible speed for the audit | above 2500 m/min (150 km/h) | Racing pigeons average 80–110 km/h |
