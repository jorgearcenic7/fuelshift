import { describe, it, expect } from "vitest";
import { DAY } from "../../feedback/src/policy";
import { purge } from "../../feedback/src/index";
import { localDb } from "./db";
import {
  inbox,
  search,
  detail,
  image,
  update,
  remove,
  reveal,
} from "../src/suggestions";

const now = Date.UTC(2026, 11, 23);
function setup() {
  const base = localDb();
  const insert = base.sqlite.prepare(
    "INSERT INTO suggestions(id,created_at,category,message,status,email,context) VALUES (?,?, 'idea',?,?,?,?)",
  );
  insert.run(
    "one",
    now - 10,
    "Revisar el mapa",
    "revisada",
    "example@example.invalid",
    '{"view":"mapa"}',
  );
  insert.run(
    "two",
    now - 181 * DAY,
    "Segundo",
    "nueva",
    "old@example.invalid",
    null,
  );
  insert.run("expired", now - 366 * DAY, "Antigua", "nueva", null, null);
  base.sqlite.exec(
    "INSERT INTO submission_log VALUES ('reservation','synthetic',1)",
  );
  base.migrate();
  return base;
}
describe("administración de sugerencias sobre SQLite", () => {
  it("conserva los datos y las reservas de 0001, admite el INSERT antiguo y mantiene la purga", async () => {
    const { sqlite, db } = setup();
    expect(
      sqlite.prepare("SELECT COUNT(*) AS n FROM suggestions").get()?.n,
    ).toBe(3);
    expect(
      sqlite.prepare("SELECT COUNT(*) AS n FROM submission_log").get()?.n,
    ).toBe(1);
    expect(await detail(db, "one", now)).toMatchObject({
      status: "en_revision",
      createdAt: now - 10,
      updatedAt: now - 10,
      version: 0,
      message: "Revisar el mapa",
      hasEmail: true,
      hasContext: true,
    });
    expect(await reveal(db, "one", "email", now)).toEqual({
      value: "example@example.invalid",
    });
    expect(await reveal(db, "one", "context", now)).toEqual({
      value: '{"view":"mapa"}',
    });
    expect(await reveal(db, "two", "email", now)).toEqual({ value: null });
    expect((await inbox(db, now)).counts).toEqual({
      nueva: 1,
      en_revision: 1,
      corregida: 0,
      denegada: 0,
    });
    await expect(detail(db, "expired", now)).rejects.toMatchObject({
      status: 404,
    });
    sqlite
      .prepare(
        "INSERT INTO suggestions(id,created_at,category,message) VALUES ('new',?,'other','Prueba')",
      )
      .run(now);
    expect((await detail(db, "new", now)).status).toBe("nueva");
    await purge(db, now);
    expect(
      sqlite.prepare("SELECT id FROM suggestions WHERE id='expired'").get(),
    ).toBeUndefined();
    expect(
      sqlite.prepare("SELECT email FROM suggestions WHERE id='two'").get()
        ?.email,
    ).toBeNull();
    sqlite.close();
  });
  it("busca texto literal y pagina sin mostrar información privada", async () => {
    const { db, sqlite } = setup();
    const results = await search(
      db,
      { q: "mapa", status: "en_revision", sort: "oldest" },
      now,
    );
    expect(results.total).toBe(1);
    expect(results.items[0]).not.toHaveProperty("email");
    expect(await search(db, { q: "%" }, now)).toMatchObject({ total: 0 });
    expect(await search(db, { q: "example.invalid" }, now)).toMatchObject({
      total: 0,
    });
    expect(await search(db, { page: 2 }, now)).toMatchObject({
      items: [],
      total: 2,
    });
    await expect(search(db, { sort: "otra" }, now)).rejects.toMatchObject({
      status: 400,
    });
    sqlite.close();
  });
  it("solo confirma la versión actual y exige motivo y confirmación de borrado", async () => {
    const { db, sqlite } = setup();
    const changes = {
      status: "denegada",
      notes: "Privada",
      draft: "Borrador",
      reason: "Fuera del ámbito",
      version: 0,
    };
    await expect(
      update(db, "one", { ...changes, reason: "" }, now),
    ).rejects.toMatchObject({ status: 400 });
    expect(await update(db, "one", changes, now)).toMatchObject({
      ...changes,
      updatedAt: now,
      version: 1,
    });
    await expect(update(db, "one", changes, now)).rejects.toMatchObject({
      status: 409,
    });
    await expect(
      remove(db, "one", { version: 1, confirm: "two" }, now),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      remove(db, "one", { version: 0, confirm: "one" }, now),
    ).rejects.toMatchObject({ status: 409 });
    await remove(db, "one", { version: 1, confirm: "one" }, now);
    await expect(detail(db, "one", now)).rejects.toMatchObject({ status: 404 });
    sqlite.close();
  });

  it("cuenta y sirve las imágenes vigentes, también sin su migración", async () => {
    const { sqlite, db } = setup();
    const insert = sqlite.prepare(
      "INSERT INTO suggestion_images VALUES (?,?,?,?)",
    );
    insert.run("one", 0, now - 10, "/9j/AAAA");
    insert.run("two", 0, now - 91 * DAY, "/9j/AAAA");
    expect((await detail(db, "one", now)).images).toBe(1);
    expect((await detail(db, "two", now)).images).toBe(0);
    const response = await image(db, "one", 0, now);
    expect(response.headers.get("Content-Type")).toBe("image/jpeg");
    expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([
      0xff, 0xd8, 0xff, 0, 0, 0,
    ]);
    for (const [id, position] of [
      ["one", 1],
      ["two", 0],
      ["expired", 0],
    ] as const)
      await expect(image(db, id, position, now)).rejects.toMatchObject({
        status: 404,
      });
    sqlite.exec("DROP TABLE suggestion_images");
    expect((await detail(db, "one", now)).images).toBe(0);
  });
});
