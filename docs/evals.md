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

## Metric registry

`evals.registry` (`GET /api/evals/registry`) lists the metric declarations
from active Controller packs in `monitor` and `full` mode. Both reads
require an Operator or Owner. Registry pages default to 20 declarations
and accept `limit` up to 50 and `detail=compact|full`. Repeat the same
parameters with `next_cursor` to continue. A change to the active pack
digest invalidates the cursor. Retired declarations remain visible in
the registry.

An admin Operator selects a signed pack by exact version and artifact
digest in the Controller's Plugin host activation policy. Removing its
pin and restarting the Controller removes its metrics. Recorded facts
remain in the ledger. Publishing additional versions leaves the active
generation unchanged. Registry diagnostics list selected packs that
failed validation.

The first-party `evals-cache`, `evals-tools`, and `evals-mcp` packs include
interactive sessions and managed children. Their p95 estimates use log2
histograms, so they have bucket resolution. The MCP pagination metric uses
the captured `calls.result` operation, and both p95 guardrails are
descriptive in v1.
