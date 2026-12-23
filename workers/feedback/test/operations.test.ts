import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import { describe, expect, it } from "vitest";

import { DAY, FEEDBACK_POLICY, HOUR } from "../src/policy";

const schema = readFileSync(
  new URL("../migrations/0001_sugerencias.sql", import.meta.url),
  "utf8",
);
const query = (name: string) =>
  readFileSync(new URL(`../queries/${name}.sql`, import.meta.url), "utf8");
const now = Date.UTC(2026, 11, 12, 12);
const fixedClock = (sql: string) =>
  sql.replace("CAST(strftime('%s', 'now') AS INTEGER) * 1000", String(now));

function database() {
  const db = new DatabaseSync(":memory:");
  db.exec(schema);
  return db;
}

describe("operación privada de sugerencias", () => {
  it("consulta agregados sin acceder a mensajes ni correos en la salida", () => {
    const db = database();
    try {
      db.prepare(
        "INSERT INTO suggestions (id, created_at, category, message, email, status) VALUES (?, ?, 'idea', ?, ?, ?)",
      ).run("a", now, "mensaje privado", "persona@ejemplo.es", "nueva");
      db.prepare(
        "INSERT INTO suggestions (id, created_at, category, message, status) VALUES (?, ?, 'other', 'revisada', 'revisada')",
      ).run("b", now - DAY);
      const log = db.prepare(
        "INSERT INTO submission_log VALUES (?, 'red-seudónima', ?)",
      );
      log.run("reciente", now - HOUR);
      log.run("vencida", now - DAY - 1);
      db.exec("PRAGMA query_only=ON");
      const result = db.prepare(fixedClock(query("estado"))).get();
      expect(result).toEqual({
        comprobado_utc: "2026-12-12 12:00:00",
        sugerencias_conservadas: 2,
        nuevas: 1,
        revisadas: 1,
        corregidas: 0,
        denegadas: 0,
        reservas_ultimas_24h: 1,
      });
      expect(JSON.stringify(result)).not.toContain("persona@ejemplo.es");
    } finally {
      db.close();
    }
  });

  it("detecta los tres incumplimientos tras la gracia horaria, sin borrar datos", () => {
    const db = database();
    try {
      const insert = db.prepare(
        "INSERT INTO suggestions (id, created_at, category, message, email) VALUES (?, ?, 'idea', 'privado', ?)",
      );
      const messageCutoff =
        now -
        FEEDBACK_POLICY.retentionDays * DAY -
        FEEDBACK_POLICY.purgeEveryHours * HOUR;
      const emailCutoff =
        now -
        FEEDBACK_POLICY.emailRetentionDays * DAY -
        FEEDBACK_POLICY.purgeEveryHours * HOUR;
      insert.run("mensaje-vencido", messageCutoff - 1, null);
      insert.run("mensaje-en-limite", messageCutoff, null);
      insert.run("correo-vencido", emailCutoff - 1, "privado@ejemplo.es");
      insert.run("correo-en-limite", emailCutoff, "privado@ejemplo.es");
      const log = db.prepare(
        "INSERT INTO submission_log VALUES (?, 'red-seudónima', ?)",
      );
      const logCutoff =
        now -
        (FEEDBACK_POLICY.logRetentionHours + FEEDBACK_POLICY.purgeEveryHours) *
          HOUR;
      log.run("reserva-vencida", logCutoff - 1);
      log.run("reserva-en-limite", logCutoff);
      db.exec("PRAGMA query_only=ON");
      expect(db.prepare(fixedClock(query("purga-pendiente"))).get()).toEqual({
        sugerencias_conservadas: 4,
        sugerencias_fuera_de_plazo: 1,
        correos_fuera_de_plazo: 1,
        reservas_fuera_de_plazo: 1,
      });
      expect(db.prepare("SELECT COUNT(*) AS n FROM suggestions").get()).toEqual(
        { n: 4 },
      );
    } finally {
      db.close();
    }
  });

  it("la bandeja se limita a 50 mensajes y omite correo, contexto y reservas", () => {
    const db = database();
    try {
      const insert = db.prepare(
        "INSERT INTO suggestions (id, created_at, category, message, email, context) VALUES (?, ?, 'idea', 'privado', 'correo@ejemplo.es', '{}')",
      );
      for (let index = 0; index < 60; index++)
        insert.run(String(index), now + index);
      db.exec("PRAGMA query_only=ON");
      const rows = db.prepare(query("recientes")).all();
      expect(rows).toHaveLength(50);
      expect(rows[0]?.id).toBe("59");
      expect(Object.keys(rows[0]!)).toEqual([
        "id",
        "fecha_utc",
        "category",
        "message",
        "status",
      ]);
    } finally {
      db.close();
    }
  });
});
