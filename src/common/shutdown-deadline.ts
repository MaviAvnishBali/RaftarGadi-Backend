/**
 * BullMQ workers can hang on close after a Redis outage, so shutdown gets a deadline.
 * `once` matters: a lasting listener would stop Nest from re-raising the signal.
 */
export function exitAfterShutdownDeadline(ms = 10_000): void {
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => setTimeout(() => process.exit(0), ms).unref());
  }
}
