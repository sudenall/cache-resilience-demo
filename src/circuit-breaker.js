// Generic, per-key circuit breaker. Not tied to any particular
// infrastructure client — checkout-resilient.js keeps one instance per SKU.

const CLOSED = 'CLOSED';
const OPEN = 'OPEN';
const HALF_OPEN = 'HALF_OPEN';

export class CircuitBreaker {
  constructor({ failureThreshold = 4, cooldownMs = 500 } = {}) {
    this.failureThreshold = failureThreshold;
    this.cooldownMs = cooldownMs;
    this.state = CLOSED;
    this.consecutiveFailures = 0;
    this.openedAt = null;
    this.lastKnownGood = null;
    this.trips = 0;
  }

  get isOpen() {
    if (this.state === OPEN && Date.now() - this.openedAt >= this.cooldownMs) {
      this.state = HALF_OPEN;
    }
    return this.state === OPEN;
  }

  recordSuccess(value) {
    this.consecutiveFailures = 0;
    this.state = CLOSED;
    this.openedAt = null;
    if (value !== undefined) this.lastKnownGood = value;
  }

  recordFailure() {
    this.consecutiveFailures += 1;
    if (this.state === HALF_OPEN || this.consecutiveFailures >= this.failureThreshold) {
      if (this.state !== OPEN) this.trips += 1;
      this.state = OPEN;
      this.openedAt = Date.now();
    }
  }

  hasFallback() {
    return this.lastKnownGood !== null;
  }
}

export const CircuitBreakerState = { CLOSED, OPEN, HALF_OPEN };
