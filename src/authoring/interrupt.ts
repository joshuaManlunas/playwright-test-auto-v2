// The protected launcher forwards these signals to its process group. Detached
// CLI sessions and peer groups have separate owners and need explicit cleanup.
const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;

export function onInterrupt(stop: () => void) {
  for (const signal of signals) process.once(signal, stop);
  return () => {
    for (const signal of signals) process.off(signal, stop);
  };
}
