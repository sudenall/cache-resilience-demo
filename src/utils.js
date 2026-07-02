export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const randomBetween = (min, max) => min + Math.random() * (max - min);

/** Full-jitter exponential backoff delay for retry attempt `n` (0-indexed). */
export const backoffWithJitter = (n, baseMs = 20, capMs = 400) => {
  const exp = Math.min(capMs, baseMs * 2 ** n);
  return Math.random() * exp;
};

export function chunk(items, size) {
  const chunks = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}
