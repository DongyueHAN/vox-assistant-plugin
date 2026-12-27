export function memoryTable() {
  const map = new Map();
  return {
    get(key) {
      return map.get(key);
    },
    *entries() {
      yield* map.entries();
    },
    *keys() {
      yield* map.keys();
    },
    get size() {
      return map.size;
    },
    async put(key, value) {
      map.set(key, value);
    },
    async delete(key) {
      return map.delete(key);
    },
    async deleteMany(keys) {
      let count = 0;
      for (const key of keys) if (map.delete(key)) count++;
      return count;
    },
  };
}

export function memoryTables() {
  return {
    records: memoryTable(),
    revisions: memoryTable(),
    candidates: memoryTable(),
    writes: memoryTable(),
    bindings: memoryTable(), runs: memoryTable(), grants: memoryTable(), receivers:memoryTable(),listenerprefs:memoryTable(), couplings:memoryTable(),scopeupgrade:memoryTable(),chattoolconfig:memoryTable(), policy:memoryTable(), maintenance: memoryTable(), forgotten: memoryTable(),
  };
}

export function source(label = 'source') {
  return {kind: 'user', actor: 'test', quote: label};
}