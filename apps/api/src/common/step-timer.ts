/** Below this total nothing is logged. */
export const SLOW_OPERATION_MS = 2_000;

interface WarnLogger {
  warn(entry: object): void;
}

/**
 * Time spent in each step of one slow-prone operation, logged only when the total is high.
 * `mark` names the step that starts, so a step that throws is known by its name.
 * The fields reach the log as they are: ids and numbers only, no names, no amounts.
 */
export class StepTimer {
  private readonly steps: Record<string, number> = {};
  private readonly startedAt: number;
  private since: number;

  constructor(
    private current: string,
    private readonly now: () => number = () => performance.now(),
  ) {
    this.startedAt = this.since = now();
  }

  /** Ends the running step and starts `next`. */
  mark(next: string): void {
    this.close();
    this.current = next;
  }

  report(
    logger: WarnLogger,
    msg: string,
    fields: Record<string, string | null>,
    failed: boolean,
  ): void {
    this.close();
    const totalMs = Math.round(this.since - this.startedAt);
    if (totalMs <= SLOW_OPERATION_MS) return;
    logger.warn({
      msg,
      ...fields,
      totalMs,
      steps: Object.fromEntries(
        Object.entries(this.steps).map(([name, ms]) => [name, Math.round(ms)]),
      ),
      ...(failed ? { failedStep: this.current } : {}),
    });
  }

  private close(): void {
    const at = this.now();
    this.steps[this.current] = (this.steps[this.current] ?? 0) + (at - this.since);
    this.since = at;
  }
}
