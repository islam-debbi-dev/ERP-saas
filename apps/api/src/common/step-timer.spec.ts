import { StepTimer } from './step-timer';

function run(durations: [string, number][], failed = false) {
  let at = 100;
  const warn = jest.fn<void, [object]>();
  const timer = new StepTimer(durations[0]![0], () => at);
  durations.forEach(([name, ms], i) => {
    if (i > 0) timer.mark(name);
    at += ms;
  });
  timer.report({ warn }, 'Slow', { saleId: 's1' }, failed);
  return warn;
}

describe('StepTimer', () => {
  it('logs nothing up to the limit', () => {
    expect(
      run([
        ['lock', 1_500],
        ['audit', 500],
      ]),
    ).not.toHaveBeenCalled();
  });

  it('logs one entry with the time of each step above the limit', () => {
    const warn = run([
      ['lock', 1_500],
      ['numbering', 400],
      ['lock', 101],
    ]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith({
      msg: 'Slow',
      saleId: 's1',
      totalMs: 2_001,
      steps: { lock: 1_601, numbering: 400 },
    });
  });

  it('names the step that was running when the operation failed', () => {
    const warn = run(
      [
        ['lock', 10],
        ['stockLock', 6_000],
      ],
      true,
    );
    expect(warn.mock.calls[0]?.[0]).toMatchObject({ failedStep: 'stockLock', totalMs: 6_010 });
  });
});
