/** Accumulates per-phase wall-clock durations. Disabled instances add no overhead beyond a fn call. */
export class Timing {
  private totals = new Map<string, number>();
  readonly enabled: boolean;
  readonly startedAt = performance.now();

  constructor(enabled = false) {
    this.enabled = enabled;
  }

  async time<T>(label: string, fn: () => Promise<T> | T): Promise<T> {
    if (!this.enabled) return fn();
    const t0 = performance.now();
    try {
      return await fn();
    } finally {
      this.add(label, performance.now() - t0);
    }
  }

  add(label: string, ms: number): void {
    this.totals.set(label, (this.totals.get(label) ?? 0) + ms);
  }

  rows(): { label: string; ms: number }[] {
    return [...this.totals.entries()].map(([label, ms]) => ({ label, ms }));
  }

  totalMs(): number {
    return performance.now() - this.startedAt;
  }
}

export const fmtMs = (ms: number): string => (ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${Math.round(ms)}ms`);

/** Renders the timing summary that `--timing` prints to stderr. */
export function formatTiming(t: Timing): string {
  const rows = t.rows();
  const width = Math.max(6, ...rows.map((r) => r.label.length));
  const lines = ['⏱  per-phase timing'];
  for (const r of rows) lines.push(`   ${r.label.padEnd(width)}  ${fmtMs(r.ms).padStart(8)}`);
  lines.push(`   ${'total'.padEnd(width)}  ${fmtMs(t.totalMs()).padStart(8)}`);
  return lines.join('\n');
}
