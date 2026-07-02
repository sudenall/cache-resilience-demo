/**
 * The naive checkout path: a cache miss goes straight to the ledger, and
 * any failure (transient or fatal) is left to propagate as a raw
 * exception. No coalescing, no retries, no circuit breaker.
 */
export class NaiveCheckoutWorker {
  constructor(edgeCache, ledger) {
    this.edgeCache = edgeCache;
    this.ledger = ledger;
  }

  async handle(order) {
    let record;
    try {
      record = await this.edgeCache.get(order.sku);
    } catch {
      record = await this.ledger.fetch(order.sku); // may throw -- left uncaught
      this.edgeCache.set(order.sku, record);
    }
    return { status: 'SUCCESS', order, record };
  }
}
