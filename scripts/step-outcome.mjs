/**
 * How a step of `npm run check:changed` ended, as `spawnSync` reports it. A failing step names
 * its exit code, the signal that stopped it, or why it could not start: a step killed from
 * outside (a signal, the memory limit of a shared machine) prints nothing of its own, and
 * "FAIL" alone would not tell it from an error the step reported.
 */

/**
 * @param {{ status: number | null, signal: string | null, error?: Error }} run
 * @returns {{ ok: boolean, detail: string | null }}
 */
export function stepOutcome(run) {
  if (run.error) return { ok: false, detail: `could not start: ${run.error.message}` };
  if (run.signal) return { ok: false, detail: `stopped by ${run.signal}` };
  if (run.status === 0) return { ok: true, detail: null };
  return { ok: false, detail: `exit ${run.status}` };
}

/**
 * The summary line of a step: `ok   <title>`, or `FAIL <title> (<detail>)`.
 * @param {{ title: string, ok: boolean, detail: string | null }} result
 */
export function summaryLine({ title, ok, detail }) {
  return ok ? `ok   ${title}` : `FAIL ${title} (${detail})`;
}
