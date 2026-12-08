import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

export function localDatabase(path = ':memory:') {
  const sqlite = new DatabaseSync(path);
  const initialized = sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'private_images'").get();
  if (!initialized) sqlite.exec(readFileSync(new URL('../drizzle/0000_private_images.sql', import.meta.url), 'utf8'));
  return {
    sqlite,
    prepare(sql) {
      return {
        bind(...values) {
          const statement = sqlite.prepare(sql);
          const bindings = values.map((value) => value instanceof ArrayBuffer ? new Uint8Array(value) : value);
          const row = (item) => item?.payload ? { ...item, payload: Array.from(item.payload) } : item;
          return {
            async first() { return row(statement.get(...bindings)) ?? null; },
            async all() { return { results: statement.all(...bindings).map(row) }; },
            async run() { return { meta: statement.run(...bindings) }; }
          };
        }
      };
    }
  };
}
