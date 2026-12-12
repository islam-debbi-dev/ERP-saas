import { type DayRange, type StatMeasure } from '@erp/shared';
import { type EngineDimension } from './registry';
import {
  components,
  type EngineFilters,
  runsAgree,
  type StatsReach,
  type StatsRunInput,
  type StatsRunResult,
} from './stats-query.service';

type Sets = readonly (readonly EngineDimension[])[];

/** One question put to the engine: what to read, over which range, filters and reach. */
export interface RunRequest {
  measures: readonly StatMeasure[];
  sets: Sets;
  range: DayRange;
  filters: EngineFilters;
  reach: StatsReach;
}

interface Held {
  key: string;
  measures: readonly StatMeasure[];
  sets: Sets;
  result: Promise<StatsRunResult>;
}

interface Waiting {
  req: RunRequest;
  key: string;
  settle: (held: Held) => void;
}

const setKey = (set: readonly EngineDimension[]) => set.join('>');

/**
 * The answer of a held run for the measures and grouping sets a caller asked: the same rows
 * and cells (so the figures are the engine's own), picked by measure and by set.
 */
function view(
  res: StatsRunResult,
  held: { measures: readonly StatMeasure[]; sets: Sets },
  measures: readonly StatMeasure[],
  sets: Sets,
): StatsRunResult {
  const at = measures.map((m) => held.measures.indexOf(m));
  const of = sets.map((s) => held.sets.findIndex((h) => setKey(h) === setKey(s)));
  const keep = new Set(measures.flatMap(components));
  return {
    sets: of.map((i) =>
      res.sets[i]!.map((r) => ({ keys: r.keys, cells: at.map((j) => r.cells[j]!) })),
    ),
    blank: at.map((j) => res.blank[j]!),
    notApplicable: Object.fromEntries(
      Object.entries(res.notApplicable).filter(([m]) => keep.has(m as StatMeasure)),
    ),
  };
}

/**
 * The engine runs of one request, sent together. A caller asks as it always did; the runs
 * asked in the same tick with the same range, filters and reach are sent as one run when each
 * measure keeps its own source (`runsAgree`), with the union of the measures and of the
 * grouping sets, and each caller gets its measures and sets back. A run asked later, for
 * measures and sets an earlier run holds, is answered from it. A run that cannot join another
 * is sent alone, as before.
 */
export class RunBatch {
  private readonly held: Held[] = [];
  private waiting: Waiting[] = [];
  private scheduled = false;
  /** The engine runs sent so far (a test reads it). */
  sent = 0;

  constructor(private readonly engine: (input: StatsRunInput) => Promise<StatsRunResult>) {}

  run(req: RunRequest): Promise<StatsRunResult> {
    const key = JSON.stringify([req.range, req.filters, req.reach]);
    const covers = (h: Held) =>
      h.key === key &&
      req.measures.every((m) => h.measures.includes(m)) &&
      req.sets.every((s) => h.sets.some((x) => setKey(x) === setKey(s)));
    const hit = this.held.find(covers);
    if (hit) return hit.result.then((res) => view(res, hit, req.measures, req.sets));
    return new Promise<StatsRunResult>((resolve, reject) => {
      this.waiting.push({
        req,
        key,
        settle: (held) => {
          void held.result.then((res) => resolve(view(res, held, req.measures, req.sets)), reject);
        },
      });
      if (!this.scheduled) {
        this.scheduled = true;
        queueMicrotask(() => this.flush());
      }
    });
  }

  private flush(): void {
    this.scheduled = false;
    const batch = this.waiting;
    this.waiting = [];
    const groups = new Map<string, Waiting[]>();
    for (const w of batch) groups.set(w.key, [...(groups.get(w.key) ?? []), w]);
    for (const [key, list] of groups) {
      const clusters: Waiting[][] = [];
      for (const w of list) {
        const into = clusters.find((c) =>
          runsAgree(
            [...c, w].map((x) => x.req),
            w.req.filters,
          ),
        );
        if (into) into.push(w);
        else clusters.push([w]);
      }
      for (const cluster of clusters) this.send(key, cluster);
    }
  }

  private send(key: string, cluster: Waiting[]): void {
    const measures = [...new Set(cluster.flatMap((w) => w.req.measures))];
    const sets: EngineDimension[][] = [];
    for (const w of cluster)
      for (const s of w.req.sets) if (!sets.some((x) => setKey(x) === setKey(s))) sets.push([...s]);
    const first = cluster[0]!.req;
    this.sent++;
    const held: Held = {
      key,
      measures,
      sets,
      result: this.engine({
        range: first.range,
        measures,
        sets,
        filters: first.filters,
        reach: first.reach,
        finance: false,
      }),
    };
    this.held.push(held);
    for (const w of cluster) w.settle(held);
  }
}
