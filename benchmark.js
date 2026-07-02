import { Order, HOT_SKU } from './src/domain.js';
import { EdgeCache } from './src/edge-cache.js';
import { InventoryLedger, CORRUPT_SKU } from './src/inventory-ledger.js';
import { NaiveCheckoutWorker } from './src/checkout-naive.js';
import { ResilientCheckoutWorker } from './src/checkout-resilient.js';
import { IncidentCommander } from './src/incident-commander.js';

const ORDER_COUNT = 60;
const CONCURRENCY = 12;
const CHAOS_PARTITION_RATE = 0.6;
const LEDGER_MAX_CONNECTIONS = 4;
const LEDGER_TIMEOUT_RATE = 0.15;

function buildFlashSaleWorkload() {
  const orders = [];
  for (let i = 0; i < ORDER_COUNT; i++) {
    let sku = HOT_SKU;
    if (i % 15 === 14) sku = CORRUPT_SKU; // occasional unreadable ledger record
    else if (i % 5 === 0) sku = `SKU-COLD-${i}`; // cold, unrelated SKU
    orders.push(new Order(sku));
  }
  return orders;
}

async function runScenario(WorkerClass, scenarioName) {
  const edgeCache = new EdgeCache({ ttlMs: 2000 });
  const ledger = new InventoryLedger({
    maxConnections: LEDGER_MAX_CONNECTIONS,
    timeoutRate: LEDGER_TIMEOUT_RATE,
  });
  edgeCache.seed(HOT_SKU, { sku: HOT_SKU, price: 249.0, stock: 1200 });

  const worker = new WorkerClass(edgeCache, ledger);
  const commander = new IncidentCommander(worker, scenarioName);

  const orders = buildFlashSaleWorkload();
  // Simulate the flash-sale price update expiring every hot key at once,
  // then a network partition during the resulting stampede window.
  edgeCache.triggerFlashExpiry();
  edgeCache.setChaosPartition(CHAOS_PARTITION_RATE);

  const metrics = await commander.orchestrateSiege(orders, CONCURRENCY);
  return metrics;
}

function printRow(label, naive, resilient) {
  console.log(`${label.padEnd(30)} ${String(naive).padStart(12)} ${String(resilient).padStart(12)}`);
}

async function main() {
  console.log(`Flash Sale Siege benchmark — ${ORDER_COUNT} orders / concurrency ${CONCURRENCY}\n`);

  const naive = await runScenario(NaiveCheckoutWorker, 'Naive Checkout');
  const resilient = await runScenario(ResilientCheckoutWorker, 'Resilient Checkout');

  console.log(`${''.padEnd(30)} ${'Naive'.padStart(12)} ${'Resilient'.padStart(12)}`);
  console.log('-'.repeat(56));
  printRow('Successes', naive.successes, resilient.successes);
  printRow('Degraded (stale fallback)', naive.degraded, resilient.degraded);
  printRow('Structured escalations', naive.escalations, resilient.escalations);
  printRow('Pages triggered', naive.pagesTriggered, resilient.pagesTriggered);
  printRow('Engineer-minutes burned', naive.engineerMinutesBurned, resilient.engineerMinutesBurned);
  printRow('Tokens consumed', naive.tokensConsumed, resilient.tokensConsumed);
  printRow('Dedup requests avoided', naive.deduplicatedRequestsAvoided, resilient.deduplicatedRequestsAvoided);
  printRow('Breaker trips', naive.breakerTrips, resilient.breakerTrips);
  console.log('-'.repeat(56));

  const minutesSaved = naive.engineerMinutesBurned - resilient.engineerMinutesBurned;
  const tokenSavingsPct = (
    ((naive.tokensConsumed - resilient.tokensConsumed) / naive.tokensConsumed) *
    100
  ).toFixed(1);

  console.log(`\nEngineer time saved:   ${minutesSaved} minutes`);
  console.log(`Token efficiency gain: ${tokenSavingsPct}%`);
}

main();
