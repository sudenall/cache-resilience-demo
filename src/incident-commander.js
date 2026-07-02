import { chunk, randomBetween } from './utils.js';

// Simulated cost of routing a failure through the AI Triage Assistant and,
// when necessary, paging a human. A raw exception forces the assistant to
// parse a full stack trace and still often ends in a page; a structured
// escalation is a clean, bounded report that rarely needs a human at all.
const COST = {
  RAW_EXCEPTION: { tokens: [900, 950], minutes: [10, 14], pages: 1 },
  STRUCTURED_ESCALATION: { tokens: [30, 45], minutes: [0.5, 1.5], pages: 0 },
  DEGRADED_FALLBACK: { tokens: [0, 0], minutes: [0, 0], pages: 0 },
  LOCAL_SUCCESS: { tokens: [0, 0], minutes: [0, 0], pages: 0 },
};

const roll = ([min, max]) => Math.round(randomBetween(min, max));

/**
 * Orchestrates a batch of orders through a checkout worker (naive or
 * resilient), routing every outcome through a simulated AI Triage
 * Assistant + on-call escalation path, and tallying the cost of each.
 */
export class IncidentCommander {
  constructor(worker, scenarioName) {
    this.worker = worker;
    this.scenarioName = scenarioName;
    this.resetMetrics();
  }

  resetMetrics() {
    this.metrics = {
      totalOrders: 0,
      successes: 0,
      degraded: 0,
      escalations: 0,
      pagesTriggered: 0,
      engineerMinutesBurned: 0,
      tokensConsumed: 0,
      deduplicatedRequestsAvoided: 0,
      breakerTrips: 0,
    };
    this.eventLog = [];
  }

  _logEvent(type, message, { tokens = 0, minutes = 0 } = {}) {
    this.eventLog.push({ ts: Date.now(), type, message, tokens, minutes });
  }

  _applyCost(kind) {
    const cost = COST[kind];
    const tokens = roll(cost.tokens);
    const minutes = roll(cost.minutes) || cost.minutes[0];
    this.metrics.tokensConsumed += tokens;
    this.metrics.engineerMinutesBurned += minutes;
    this.metrics.pagesTriggered += cost.pages;
    return { tokens, minutes };
  }

  async orchestrateBatch(order) {
    try {
      const result = await this.worker.handle(order);
      this.metrics.totalOrders += 1;

      if (result.status === 'SUCCESS') {
        this.metrics.successes += 1;
        this._applyCost('LOCAL_SUCCESS');
        this._logEvent('SUCCESS', `${order.id} resolved from ${this.scenarioName}`, {});
      } else if (result.status === 'DEGRADED') {
        this.metrics.degraded += 1;
        this._applyCost('DEGRADED_FALLBACK');
        this._logEvent('DEGRADED', `${order.id} served stale last-known-good price`, {});
      } else if (result.status === 'ESCALATED') {
        this.metrics.escalations += 1;
        const cost = this._applyCost('STRUCTURED_ESCALATION');
        this._logEvent(
          'ESCALATED',
          `${order.id} escalated: ${result.incidentReport.code}`,
          cost
        );
      }
    } catch (err) {
      this.metrics.totalOrders += 1;
      const cost = this._applyCost('RAW_EXCEPTION');
      this._logEvent('PAGED', `${order.id} paged on-call: ${err.message}`, cost);
    }
  }

  async orchestrateSiege(orders, concurrency = 12) {
    for (const batch of chunk(orders, concurrency)) {
      await Promise.all(batch.map((order) => this.orchestrateBatch(order)));
    }

    this.metrics.deduplicatedRequestsAvoided = this.worker.deduplicatedRequestsAvoided ?? 0;
    this.metrics.breakerTrips = this.worker.breakers
      ? [...this.worker.breakers.values()].reduce((sum, b) => sum + b.trips, 0)
      : 0;

    return this.metrics;
  }
}
