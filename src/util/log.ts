import pc from 'picocolors';

let quiet = false;
export const setQuiet = (q: boolean) => { quiet = q; };
export const info = (m: string) => { if (!quiet) console.error(pc.cyan('›'), m); };
export const warn = (m: string) => { if (!quiet) console.error(pc.yellow('!'), m); };

export function progress(label: string, done: number, total: number): void {
  if (quiet || !process.stderr.isTTY || total === 0) return;
  process.stderr.write(`\r${pc.dim(`  ${label}`)} ${done}/${total}   `);
  if (done >= total) process.stderr.write('\n');
}
