import { StockCacheMissError } from './domain.js';
import { sleep, randomBetween } from './utils.js';

/**
 * In-memory stand-in for a Redis-style edge cache. Entries share a TTL so
 * that a flash-sale price update expires a whole batch of hot keys at
 * once -- that synchronized expiry is what triggers the stampede.
 */
export class EdgeCache {
  constructor({ ttlMs = 2000 } = {}) {
    this.ttlMs = ttlMs;
    this.store = new Map();
    this.chaosPartitionRate = 0;
    this.metrics = { hits: 0, misses: 0, errors: 0 };
  }

  seed(sku, value) {
    this.store.set(sku, { value, expiresAt: Date.now() + this.ttlMs });
  }

  /** Simulates a network partition between checkout workers and the cache. */
  setChaosPartition(rate) {
    this.chaosPartitionRate = rate;
  }

  /** Expires every currently-cached key immediately (the flash-sale trigger). */
  triggerFlashExpiry() {
    for (const entry of this.store.values()) entry.expiresAt = 0;
  }

  async get(sku) {
    await sleep(randomBetween(5, 15));

    if (Math.random() < this.chaosPartitionRate) {
      this.metrics.errors += 1;
      throw new StockCacheMissError(sku);
    }

    const entry = this.store.get(sku);
    if (!entry || entry.expiresAt <= Date.now()) {
      this.metrics.misses += 1;
      throw new StockCacheMissError(sku);
    }

    this.metrics.hits += 1;
    return entry.value;
  }

  set(sku, value) {
    this.store.set(sku, { value, expiresAt: Date.now() + this.ttlMs });
  }
}
