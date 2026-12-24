function transaction(store, run) {
  store.exec("BEGIN IMMEDIATE");
  try {
    const result = run();
    store.exec("COMMIT");
    return result;
  } catch (error) {
    if (store.isTransaction) store.exec("ROLLBACK");
    throw error;
  }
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
