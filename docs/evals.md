---
description: Read Matrix Evals ledger health and understand rollups, capture and retention.
---

# Matrix Evals ledger health

Call `control.read` with
`{"name":"evals.health","input":{},"selection":{"describe":false}}` or send
`GET /api/evals/health`. The read requires an Operator or Owner. HTTP also
accepts an admin session with Operator or Owner privileges.

The `matrix.evals.health/v1` response includes ledger backend, fact row count
and SQLite file size when available. Capture totals count this Controller
process. The 24-hour capture counts come from persisted capture intervals.
Each projector reports elapsed milliseconds since its state was recorded,
the number of projected rows and its last error code, if any. `facts_24h`
counts by family using fact observation time. Only families with rows appear.

`evals.mode` is an operator-host setting that takes effect on restart.
In `off` mode the read reports process counters and empty ledger diagnostics.
In `monitor` and `full`, the Controller folds dirty closed hours every five
minutes and merges their daily totals from hourly data. Retention removes
expired raw facts, account-window observations and hourly rollups. Daily
rollups are kept. Account windows without a numeric `usedPercent` are skipped.

If hourly retention removes an hour from a day that still accepts raw facts,
its contribution stays available to that day's totals until the day closes
to late facts.
