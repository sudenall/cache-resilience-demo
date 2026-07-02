import { CircuitBreaker } from './circuit-breaker.js';
import { backoffWithJitter, sleep } from './utils.js';

const MAX_ATTEMPTS = 3;

/**
 * The resilient checkout path. On a cache miss it:
 *  1. Coalesces concurrent identical-SKU lookups into a single ledger call.
 *  2. Retries transient ledger failures with bounded exponential backoff + jitter.
 *  3. Trips a per-SKU circuit breaker after repeated failures and serves the
 *     last known good record instead of hammering the ledger.
 *  4. Converts anything it can't resolve into a structured escalation
 *     instead of letting an exception bubble out.
 */
export class ResilientCheckoutWorker {
  constructor(edgeCache, ledger) {
    this.edgeCache = edgeCache;
    this.ledger = ledger;
    this.breakers = new Map(); // sku -> CircuitBreaker
    this.inFlight = new Map(); // sku -> Promise<record>
    this.deduplicatedRequestsAvoided = 0;
  }

  _breakerFor(sku) {
    if (!this.breakers.has(sku)) {
      this.breakers.set(sku, new CircuitBreaker({ failureThreshold: 4, cooldownMs: 500 }));
    }
    return this.breakers.get(sku);
  }

  /** Fetches `sku` from the ledger, coalescing concurrent callers into one call. */
  async _coalescedFetch(sku) {
    if (this.inFlight.has(sku)) {
      this.deduplicatedRequestsAvoided += 1;
      return this.inFlight.get(sku);
    }

    const promise = this.ledger.fetch(sku).finally(() => this.inFlight.delete(sku));
    this.inFlight.set(sku, promise);
    return promise;
  }

  async _resolveViaLedger(sku) {
    const breaker = this._breakerFor(sku);

    if (breaker.isOpen) {
      if (breaker.hasFallback()) {
        return { record: breaker.lastKnownGood, degraded: true };
      }
      return { escalate: true, reason: 'BREAKER_OPEN_NO_FALLBACK' };
    }

    let lastError;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      try {
        const record = await this._coalescedFetch(sku);
        breaker.recordSuccess(record);
        return { record, degraded: false };
      } catch (err) {
        lastError = err;
        if (!err.recoverable) break; // fatal errors are never retried
        breaker.recordFailure();
        if (breaker.isOpen) break;
        await sleep(backoffWithJitter(attempt));
      }
    }

    if (breaker.hasFallback()) {
      return { record: breaker.lastKnownGood, degraded: true };
    }
    return { escalate: true, reason: lastError?.code ?? 'UNKNOWN', error: lastError };
  }

  async handle(order) {
    let record;
    try {
      record = await this.edgeCache.get(order.sku);
    } catch {
      const outcome = await this._resolveViaLedger(order.sku);

      if (outcome.escalate) {
        return {
          status: 'ESCALATED',
          order,
          incidentReport: outcome.error?.toIncidentReport?.() ?? { code: outcome.reason },
        };
      }

      record = outcome.record;
      if (!outcome.degraded) this.edgeCache.set(order.sku, record);
      return {
        status: outcome.degraded ? 'DEGRADED' : 'SUCCESS',
        order,
        record,
      };
    }
    return { status: 'SUCCESS', order, record };
  }
}
