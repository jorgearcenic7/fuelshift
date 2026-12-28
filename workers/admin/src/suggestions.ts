import { DAY, FEEDBACK_POLICY } from "../../feedback/src/policy";
import {
  statuses,
  type Status,
  type Inbox,
  type List,
  type Suggestion,
  type SuggestionDetail,
} from "../contract";
import type { AdminDB, Value } from "./types";
import { fields, HttpError, invalid } from "./http";

const baseColumns =
  "id, created_at AS createdAt, COALESCE(updated_at, created_at) AS updatedAt, category, status, substr(message,1,120) AS excerpt";
const detailColumns =
  baseColumns +
  ", message, notes, draft, reason, revision AS version, (email IS NOT NULL AND created_at >= ?) AS hasEmail, (context IS NOT NULL) AS hasContext";
const alive = (now: number) => now - FEEDBACK_POLICY.retentionDays * DAY;
const emailSince = (now: number) =>
  now - FEEDBACK_POLICY.emailRetentionDays * DAY;
const sorts = {
  newest: "created_at DESC, id DESC",
  oldest: "created_at ASC, id ASC",
  updated: "COALESCE(updated_at,created_at) DESC, id DESC",
};
const pageSize = 20;
function textField(value: unknown, max: number) {
  if (
    typeof value !== "string" ||
    [...value].length > max ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value)
  )
    invalid();
  return value.trim();
}
function revision(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    invalid();
  return value;
}
function status(value: unknown): Status {
  if (!statuses.includes(value as Status)) invalid();
  return value as Status;
}
export async function inbox(db: AdminDB, now: number): Promise<Inbox> {
  const [countsResult, recentResult] = await db.batch([
    db
      .prepare(
        "SELECT status, COUNT(*) AS n FROM suggestions WHERE created_at >= ? GROUP BY status",
      )
      .bind(alive(now)),
    db
      .prepare(
        "SELECT " +
          baseColumns +
          " FROM suggestions WHERE created_at >= ? ORDER BY created_at DESC, id DESC LIMIT 5",
      )
      .bind(alive(now)),
  ]);
  const counts = { nueva: 0, en_revision: 0, corregida: 0, denegada: 0 };
  for (const row of countsResult.results as { status: Status; n: number }[])
    counts[status(row.status)] = row.n;
  return { counts, recent: recentResult.results as Suggestion[] };
}
export async function search(
  db: AdminDB,
  raw: unknown,
  now: number,
): Promise<List> {
  const input = fields(raw, ["q", "status", "category", "sort", "page"]);
  const page = input.page ?? 1;
  if (
    typeof page !== "number" ||
    !Number.isInteger(page) ||
    page < 1 ||
    page > 250
  )
    invalid();
  const sort = input.sort ?? "newest";
  if (typeof sort !== "string" || !Object.hasOwn(sorts, sort)) invalid();
  const where = ["created_at >= ?"];
  const values: Value[] = [alive(now)];
  if (input.status !== undefined) {
    where.push("status = ?");
    values.push(status(input.status));
  }
  if (input.category !== undefined) {
    if (
      typeof input.category !== "string" ||
      !["idea", "data-error", "other"].includes(input.category)
    )
      invalid();
    where.push("category = ?");
    values.push(input.category);
  }
  if (input.q !== undefined) {
    const q = textField(input.q, 120);
    if (q) {
      where.push("instr(lower(message),lower(?)) > 0");
      values.push(q);
    }
  }
  const from = " FROM suggestions WHERE " + where.join(" AND ");
  const [count, rows] = await db.batch([
    db.prepare("SELECT COUNT(*) AS n" + from).bind(...values),
    db
      .prepare(
        "SELECT " +
          baseColumns +
          from +
          " ORDER BY " +
          sorts[sort as keyof typeof sorts] +
          " LIMIT ? OFFSET ?",
      )
      .bind(...values, pageSize, (page - 1) * pageSize),
  ]);
  return {
    items: rows.results as Suggestion[],
    total: (count.results as { n: number }[])[0].n,
    page,
    pageSize,
  };
}
type DetailRow = Omit<
  SuggestionDetail,
  "hasEmail" | "hasContext" | "images"
> & {
  hasEmail: number;
  hasContext: number;
};
const imagesSince = (now: number) =>
  now - FEEDBACK_POLICY.imageRetentionDays * DAY;
/** Sin la migración 0003 no hay tabla de imágenes: el detalle sigue abriendo. */
async function imageCount(
  db: AdminDB,
  id: string,
  now: number,
): Promise<number> {
  try {
    const row = await db
      .prepare(
        "SELECT COUNT(*) AS n FROM suggestion_images WHERE suggestion_id=? AND created_at>=?",
      )
      .bind(id, imagesSince(now))
      .first<{ n: number }>();
    return row?.n ?? 0;
  } catch {
    return 0;
  }
}
async function dto(
  db: AdminDB,
  row: DetailRow,
  now: number,
): Promise<SuggestionDetail> {
  return {
    ...row,
    images: await imageCount(db, row.id, now),
    hasEmail: Boolean(row.hasEmail),
    hasContext: Boolean(row.hasContext),
  };
}
function absent(): never {
  throw new HttpError(404, "La sugerencia ya no está disponible.");
}
export async function detail(db: AdminDB, id: string, now: number) {
  const row = await db
    .prepare(
      "SELECT " +
        detailColumns +
        " FROM suggestions WHERE id=? AND created_at>=?",
    )
    .bind(emailSince(now), id, alive(now))
    .first<DetailRow>();
  return row ? dto(db, row, now) : absent();
}
export async function reveal(
  db: AdminDB,
  id: string,
  field: "email" | "context",
  now: number,
) {
  const column =
    field === "email" ? "CASE WHEN created_at >= ? THEN email END" : "context";
  const args =
    field === "email" ? [emailSince(now), id, alive(now)] : [id, alive(now)];
  const row = await db
    .prepare(
      "SELECT " +
        column +
        " AS value FROM suggestions WHERE id=? AND created_at>=?",
    )
    .bind(...args)
    .first<{ value: string | null }>();
  return row ?? absent();
}
/** Imagen JPEG de una sugerencia vigente. */
export async function image(
  db: AdminDB,
  id: string,
  position: number,
  now: number,
): Promise<Response> {
  const row = await db
    .prepare(
      "SELECT i.jpeg FROM suggestion_images i JOIN suggestions s ON s.id=i.suggestion_id WHERE i.suggestion_id=? AND i.position=? AND i.created_at>=? AND s.created_at>=?",
    )
    .bind(id, position, imagesSince(now), alive(now))
    .first<{ jpeg: string }>();
  if (!row) absent();
  const bytes = Uint8Array.from(atob(row.jpeg), (char) => char.charCodeAt(0));
  return new Response(bytes, { headers: { "Content-Type": "image/jpeg" } });
}
async function conflict(db: AdminDB, id: string, now: number): Promise<never> {
  if (
    !(await db
      .prepare("SELECT 1 FROM suggestions WHERE id=? AND created_at>=?")
      .bind(id, alive(now))
      .first())
  )
    absent();
  throw new HttpError(
    409,
    "Otra edición ha cambiado la sugerencia. Vuelve a abrir el detalle.",
  );
}
export async function update(
  db: AdminDB,
  id: string,
  raw: unknown,
  now: number,
): Promise<SuggestionDetail> {
  const input = fields(raw, ["status", "notes", "draft", "reason", "version"]);
  const next = status(input.status);
  const reason = textField(input.reason, 500);
  if ((next === "denegada") !== Boolean(reason))
    invalid("El motivo es obligatorio solo al denegar.");
  const row = await db
    .prepare(
      "UPDATE suggestions SET status=?,notes=?,draft=?,reason=?,updated_at=?,revision=revision+1 WHERE id=? AND revision=? AND created_at>=? RETURNING " +
        detailColumns,
    )
    .bind(
      next,
      textField(input.notes, 2000),
      textField(input.draft, 2000),
      reason,
      now,
      id,
      revision(input.version),
      alive(now),
      emailSince(now),
    )
    .first<DetailRow>();
  return row ? dto(db, row, now) : conflict(db, id, now);
}
export async function remove(
  db: AdminDB,
  id: string,
  raw: unknown,
  now: number,
) {
  const input = fields(raw, ["version", "confirm"]);
  if (input.confirm !== id)
    invalid("Falta confirmar la sugerencia que quieres eliminar.");
  const result = await db
    .prepare(
      "DELETE FROM suggestions WHERE id=? AND revision=? AND created_at>=?",
    )
    .bind(id, revision(input.version), alive(now))
    .run();
  if (!result.meta.changes) await conflict(db, id, now);
}
