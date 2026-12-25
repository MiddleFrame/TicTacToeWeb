export function transaction(store, run) {
  store.exec("BEGIN IMMEDIATE");
  try {
    const result = run();
    if (result && typeof result.then === "function") throw new Error("async-transaction");
    store.exec("COMMIT");
    return result;
  } catch (error) {
    if (store.isTransaction) store.exec("ROLLBACK");
    throw error;
  }
}

export function extendSchema(store, name, versions) {
  transaction(store, () => {
    store.exec("CREATE TABLE IF NOT EXISTS tttp_extensions (name TEXT PRIMARY KEY, version INTEGER NOT NULL)");
    const current = store.prepare("SELECT version FROM tttp_extensions WHERE name=?").get(name)?.version ?? 0;
    if (!Number.isSafeInteger(current) || current < 0 || current > versions.length) throw new Error("unsupported-extension");
    for (const sql of versions.slice(current)) store.exec(sql);
    if (current !== versions.length) {
      if (store.prepare("PRAGMA foreign_key_check").get()) throw new Error("foreign-key-check");
      store.prepare("INSERT INTO tttp_extensions VALUES (?,?) ON CONFLICT(name) DO UPDATE SET version=excluded.version")
        .run(name, versions.length);
    }
  });
}

export function migrate(store, migrations) {
  store.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000");
  transaction(store, () => {
    const current = store.prepare("PRAGMA user_version").get().user_version;
    if (current < 0 || current > migrations.length) throw new Error("unsupported-schema");
    for (const sql of migrations.slice(current)) store.exec(sql);
    if (store.prepare("PRAGMA foreign_key_check").get()) throw new Error("foreign-key-check");
    store.exec("PRAGMA user_version=" + migrations.length);
  });
}

function query(store, sql, values = []) {
  const execute = () => ({ success: true, results: store.prepare(sql).all(...values) });
  return {
    bind: (...params) => query(store, sql, params),
    async first() { return store.prepare(sql).get(...values) ?? null; },
    async raw() {
      const statement = store.prepare(sql);
      statement.setReturnArrays(true);
      return statement.all(...values);
    },
    async run() {
      const { changes } = store.prepare(sql).run(...values);
      return { success: true, results: [], meta: { changes } };
    },
    async all() { return execute(); },
    execute,
  };
}

export function sqliteBinding(store) {
  return {
    prepare: sql => query(store, sql),
    async batch(statements) {
      return transaction(store, () => statements.map(statement => statement.execute()));
    },
  };
}
