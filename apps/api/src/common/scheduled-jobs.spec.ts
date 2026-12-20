import { FiscalClosingJob } from '../fiscal/fiscal-closing.job';
import { ImportFilesJanitor } from '../imports/import-files.janitor';
import { AssistantRetentionService } from '../assistant/assistant-retention.service';
import { MonthCloseService } from '../hr/month-close.service';
import { ReconcileService } from '../reconcile/reconcile.service';
import type { JobLockService } from './run-exclusive';

/** The timer path of each scheduled job must go through the advisory lock. */
describe('scheduled jobs use runExclusive', () => {
  const lock = () => {
    const runExclusive = jest.fn((_name: string, _fn: () => Promise<unknown>) =>
      Promise.resolve({
        ran: false as const,
      }),
    );
    return { runExclusive, svc: { runExclusive } as unknown as JobLockService };
  };
  const any = undefined as never;

  it.each([
    [
      'job:import-files-janitor',
      (l: JobLockService) => new ImportFilesJanitor(any, l),
      'scheduledPurge',
    ],
    [
      'job:fiscal-closing',
      (l: JobLockService) => new FiscalClosingJob(any, l, any),
      'scheduledClose',
    ],
    [
      'job:reconcile',
      (l: JobLockService) => new ReconcileService(any, any, any, l, any),
      'nightly',
    ],
    [
      'job:assistant-retention',
      (l: JobLockService) => new AssistantRetentionService(any, l, any),
      'nightly',
    ],
    [
      'job:hr-month-close',
      (l: JobLockService) => new MonthCloseService(any, any, any, any, l, any),
      'nightly',
    ],
  ] as const)('%s', async (name, make, method) => {
    const { runExclusive, svc } = lock();
    const job = make(svc) as unknown as Record<string, () => Promise<void>>;
    await job[method]!();
    expect(runExclusive).toHaveBeenCalledWith(name, expect.any(Function));
  });
});
