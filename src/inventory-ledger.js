import { HOT_SKU } from './domain.js';
import { LedgerTimeoutError, PoolExhaustedError, CorruptSkuRecordError } from './domain.js';
import { sleep, randomBetween } from './utils.js';

const CORRUPT_SKU = 'SKU-DISPLAY-UNIT-DAMAGED';

/**
 * In-memory stand-in for a connection-pooled Postgres ledger. Enforces a
 * hard cap on concurrent active queries so that an uncoalesced stampede
 * of identical lookups visibly exhausts the pool.
 */
export class InventoryLedger {
  constructor({ maxConnections = 8, timeoutRate = 0.05 } = {}) {
    this.maxConnections = maxConnections;
    this.timeoutRate = timeoutRate;
    this.activeConnections = 0;
    this.catalog = new Map([
      [HOT_SKU, { sku: HOT_SKU, price: 249.0, stock: 1200 }],
      [CORRUPT_SKU, null], // present in the ledger, but unreadable
    ]);
  }

  async fetch(sku) {
    if (this.activeConnections >= this.maxConnections) {
      throw new PoolExhaustedError(this.activeConnections, this.maxConnections);
    }

    this.activeConnections += 1;
    try {
      await sleep(randomBetween(40, 80));

      if (Math.random() < this.timeoutRate) {
        throw new LedgerTimeoutError(sku);
      }

      if (this.catalog.has(sku) && this.catalog.get(sku) === null) {
        throw new CorruptSkuRecordError(sku);
      }

      return this.catalog.get(sku) ?? { sku, price: 99.0, stock: 500 };
    } finally {
      this.activeConnections -= 1;
    }
  }
}

export { CORRUPT_SKU };
