import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import type { AdminDB, Statement, Value } from "../src/types";

export function migration(name: string) {
  return readFileSync("workers/feedback/migrations/" + name + ".sql", "utf8");
}

export function localDb() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(migration("0001_sugerencias"));
  class Query implements Statement {
    constructor(
      private sql: string,
      private args: Value[] = [],
    ) {}
    bind(...args: Value[]) {
      return new Query(this.sql, args);
    }
    async all<T>() {
      return { results: sqlite.prepare(this.sql).all(...this.args) as T[] };
    }
    async first<T>() {
      return (sqlite.prepare(this.sql).get(...this.args) as T) ?? null;
    }
    async run() {
      return {
        meta: {
          changes: Number(sqlite.prepare(this.sql).run(...this.args).changes),
        },
      };
    }
  }
  const db: AdminDB = {
    prepare: (sql) => new Query(sql),
    async batch(statements) {
      sqlite.exec("BEGIN");
      try {
        const results = [];
        for (const statement of statements) results.push(await statement.all());
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  };
  return {
    sqlite,
    db,
    migrate() {
      sqlite.exec("BEGIN");
      try {
        sqlite.exec(migration("0002_administracion"));
        sqlite.exec(migration("0003_imagenes"));
        sqlite.exec("COMMIT");
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  };
}
