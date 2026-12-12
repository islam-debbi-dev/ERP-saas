import { type StatMeasure } from '@erp/shared';
import { RunBatch } from './stats-run-batch';
import { type StatsRunInput, type StatsRunResult } from './stats-query.service';

const range = { from: '2026-11-01', to: '2026-11-30' };
const reach = { warehouseIds: null, defaultWarehouseId: null };

/** An engine that answers each cell with the measure name and the set it came from. */
function fake() {
  const calls: StatsRunInput[] = [];
  const engine = (input: StatsRunInput): Promise<StatsRunResult> => {
    calls.push(input);
    return Promise.resolve({
      sets: input.sets.map((set) => [
        {
          keys: set.map(() => 'k'),
          cells: input.measures.map((m) => ({
            measure: m,
            unit: 'DA',
            value: `${m}@${set.join('>')}`,
            estimated: false,
          })) as unknown as StatsRunResult['sets'][number][number]['cells'],
        },
      ]),
      blank: [],
      notApplicable: {},
    });
  };
  return { calls, batch: new RunBatch(engine) };
}

const ask = (
  batch: RunBatch,
  measures: StatMeasure[],
  sets: Parameters<RunBatch['run']>[0]['sets'],
  filters = {},
) => batch.run({ measures, sets, range, filters, reach });

describe('RunBatch', () => {
  it('sends the runs of one tick as one when every measure keeps its source', async () => {
    const { calls, batch } = fake();
    const [a, b] = await Promise.all([
      ask(batch, ['caTtc', 'nbBl'], [[], ['member']]),
      ask(batch, ['caTtc'], [['vehicle']]),
    ]);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.sets).toEqual([[], ['member'], ['vehicle']]);
    expect(a.sets).toHaveLength(2);
    expect(a.sets[1]![0]!.cells.map((c) => c.value)).toEqual(['caTtc@member', 'nbBl@member']);
    expect(b.sets).toHaveLength(1);
    expect(b.sets[0]![0]!.cells.map((c) => c.value)).toEqual(['caTtc@vehicle']);
  });

  it('keeps a run alone when a dimension would move a measure to another fact', async () => {
    const { calls, batch } = fake();
    // CA TTC reads the documents; by product it reads the lines: not the same figure source.
    await Promise.all([ask(batch, ['caTtc'], [['member']]), ask(batch, ['caTtc'], [['product']])]);
    expect(calls).toHaveLength(2);
  });

  it('keeps runs of another range or filter apart', async () => {
    const { calls, batch } = fake();
    await Promise.all([
      ask(batch, ['caTtc'], [['member']]),
      batch.run({
        measures: ['caTtc'],
        sets: [['vehicle']],
        range: { from: '2026-10-01', to: '2026-10-31' },
        filters: {},
        reach,
      }),
      ask(batch, ['caTtc'], [['vehicle']], { memberIds: ['m1'] }),
    ]);
    expect(calls).toHaveLength(3);
  });

  it('answers a later run from one that holds its measures and sets', async () => {
    const { calls, batch } = fake();
    await ask(batch, ['caTtc', 'nbBl'], [[], ['member']]);
    const again = await ask(batch, ['nbBl'], [['member']]);
    expect(calls).toHaveLength(1);
    expect(again.sets[0]![0]!.cells.map((c) => c.value)).toEqual(['nbBl@member']);
    await ask(batch, ['nbBl'], [['vehicle']]);
    expect(calls).toHaveLength(2);
  });
});
