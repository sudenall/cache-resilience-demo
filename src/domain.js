// Domain model + error hierarchy for the Flash Sale Siege simulation.

export const HOT_SKU = 'SKU-VELVET-SOFA-RED';

let orderSeq = 0;

export class Order {
  constructor(sku = HOT_SKU, customerId = `cust-${++orderSeq}`) {
    this.id = `order-${orderSeq}`;
    this.sku = sku;
    this.customerId = customerId;
    this.createdAt = Date.now();
  }
}

/**
 * Base class for every failure that can occur while a checkout worker
 * resolves an order. `recoverable` tells a resilient worker whether a
 * local retry/backoff/fallback is worth attempting, or whether the
 * failure must be escalated immediately.
 */
export class SiegeError extends Error {
  constructor(message, { code, recoverable, context = {} } = {}) {
    super(message);
    this.name = this.constructor.name;
    this.code = code;
    this.recoverable = recoverable;
    this.context = context;
  }

  /** Clean, bounded JSON payload for structured escalation (cheap to triage). */
  toIncidentReport() {
    return {
      code: this.code,
      message: this.message,
      recoverable: this.recoverable,
      context: this.context,
    };
  }
}

export class TransientSiegeError extends SiegeError {
  constructor(message, opts = {}) {
    super(message, { ...opts, recoverable: true });
  }
}

export class CriticalLedgerError extends SiegeError {
  constructor(message, opts = {}) {
    super(message, { ...opts, recoverable: false });
  }
}

export class StockCacheMissError extends TransientSiegeError {
  constructor(sku) {
    super(`Edge cache miss for ${sku}`, { code: 'CACHE_MISS', context: { sku } });
  }
}

export class LedgerTimeoutError extends TransientSiegeError {
  constructor(sku) {
    super(`Inventory ledger timed out resolving ${sku}`, {
      code: 'LEDGER_TIMEOUT',
      context: { sku },
    });
  }
}

export class PoolExhaustedError extends TransientSiegeError {
  constructor(active, max) {
    super(`Connection pool exhausted (${active}/${max} active)`, {
      code: 'POOL_EXHAUSTED',
      context: { active, max },
    });
  }
}

export class CorruptSkuRecordError extends CriticalLedgerError {
  constructor(sku) {
    super(`Ledger record for ${sku} is corrupt and cannot be served`, {
      code: 'CORRUPT_RECORD',
      context: { sku },
    });
  }
}
