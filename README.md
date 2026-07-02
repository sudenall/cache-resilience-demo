# Flash Sale Siege

What happens to a checkout system when a flash sale drops and the cache
entry for the hottest product expires under load? This repo runs the same
stampede workload through two checkout implementations — one that lets
every failure escalate raw, and one that absorbs most of them locally —
and measures the difference.

Zero external dependencies. Node.js ≥18, and a single self-contained HTML
page for the browser simulator.

## The scenario

A flash sale drops a limited-stock item at a discount. The price/stock
entry for that SKU is cached at the edge with a short TTL. When the sale
starts, the cache entry expires for every checkout worker at once —
dozens of concurrent orders miss the cache in the same instant and pile
onto the inventory ledger (a connection-pooled database stand-in) to
resolve price and stock.

Two checkout workers handle this identically-shaped workload:

- **`NaiveCheckoutWorker`** — a cache miss goes straight to the ledger. No
  retries, no deduplication, no circuit breaker. Any failure (a timed-out
  query, an exhausted connection pool, a corrupt record) is left to
  propagate as a raw exception.
- **`ResilientCheckoutWorker`** — coalesces concurrent lookups for the
  same SKU into a single ledger call, retries transient failures with
  bounded exponential backoff + jitter, trips a per-SKU circuit breaker
  after repeated failures (falling back to the last known good price),
  and turns anything it can't resolve into a clean, structured escalation
  instead of a stack trace.

Both paths run through an `IncidentCommander`, which routes every outcome
through a simulated **AI Triage Assistant** before anything reaches a
human on-call engineer:

- A raw, unhandled exception forces the assistant to parse a full stack
  trace (expensive — hundreds of simulated tokens) and still ends in a
  page to a human (minutes burned).
- A structured escalation is a small, bounded JSON report — cheap for the
  assistant to read, and rarely needs a human at all.
- Anything resolved locally (a coalesced lookup, a circuit-breaker
  fallback) costs nothing.

## Run the benchmark

```bash
npm start
# or: node benchmark.js
```

Prints a side-by-side comparison: successes, degraded (stale-fallback)
responses, structured escalations, pages triggered, engineer-minutes
burned, tokens consumed, requests deduplicated by coalescing, and circuit
breaker trips.

## Run the simulator

Open [`web/index.html`](web/index.html) directly in a browser, or serve
the `web/` folder statically. No build step. `Start Siege` runs the full
order burst; `Step` advances one order at a time; `Reset` clears the run.
The simulator's JS engine mirrors the logic in `src/` conceptually — it
does not import or call the Node code, so it can run standalone as a
static GitHub Pages site.

## Project layout

```
src/
  domain.js              Order + SiegeError hierarchy (recoverable vs fatal)
  edge-cache.js           EdgeCache: TTL store, synchronized flash-expiry, chaos injection
  inventory-ledger.js     InventoryLedger: connection pool, corrupt record, timeouts
  circuit-breaker.js      Generic per-key CircuitBreaker (CLOSED/OPEN/HALF_OPEN)
  checkout-naive.js       NaiveCheckoutWorker
  checkout-resilient.js   ResilientCheckoutWorker (coalescing + backoff + breaker + escalation)
  incident-commander.js   Orchestration, AI-triage cost model, metrics
  utils.js                sleep / jitter / chunk helpers
benchmark.js               CLI comparison
web/index.html              Browser simulator
```

## Credit

Architecturally inspired by
[rifaterdemsahin/distributed-cache-stampede-demo](https://github.com/rifaterdemsahin/distributed-cache-stampede-demo)
(coordinator/worker orchestration, typed recoverable/fatal errors, circuit
breaking, structured escalation, live naive-vs-resilient comparison) —
reimplemented from scratch with a different scenario, module boundaries,
metrics, and visual design.
