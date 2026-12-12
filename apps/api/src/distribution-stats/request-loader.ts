import { tenantContext } from '../common/tenant-context';

interface LoaderState<V> {
  loaded: Map<string, Promise<V | undefined>>;
  queue: Map<string, (value: Promise<V | undefined>) => void>;
  scheduled: boolean;
}

/**
 * A lookup by id, batched for the request: the ids asked in the same tick, by any caller,
 * go to `fetch` in one call, and an id already read is not read again. `scope` says what
 * the answer is a function of (a table and a period, say), so two loaders of one scope are
 * one. Outside a request nothing is kept (`tenantContext.once`) and each call reads on its
 * own. Only for reads no write of the same request changes.
 */
export function requestLoader<V>(
  scope: string,
  fetch: (ids: string[]) => Promise<Map<string, V>>,
): (ids: readonly string[]) => Promise<Map<string, V>> {
  return async (ids) => {
    const state = tenantContext.once<LoaderState<V>>(scope, () => ({
      loaded: new Map(),
      queue: new Map(),
      scheduled: false,
    }));
    const wanted = [...new Set(ids)];
    for (const id of wanted) {
      if (state.loaded.has(id)) continue;
      let settle!: (value: Promise<V | undefined>) => void;
      state.loaded.set(
        id,
        new Promise<V | undefined>((resolve) => {
          settle = resolve;
        }),
      );
      state.queue.set(id, settle);
    }
    if (state.queue.size > 0 && !state.scheduled) {
      state.scheduled = true;
      queueMicrotask(() => {
        state.scheduled = false;
        const batch = state.queue;
        state.queue = new Map();
        const read = fetch([...batch.keys()]);
        for (const [id, settle] of batch) settle(read.then((m) => m.get(id)));
      });
    }
    const values = await Promise.all(wanted.map((id) => state.loaded.get(id)!));
    const out = new Map<string, V>();
    wanted.forEach((id, i) => {
      const v = values[i];
      if (v !== undefined) out.set(id, v);
    });
    return out;
  };
}
