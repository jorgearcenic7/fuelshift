import { parseAnalyticsEvent } from "../../../src/domain/analytics";
import type { Analytics, Period, Ranked, Traffic } from "../contract";
import { readJson, record, source, SourceError, upstreamStatus } from "./http";
import type { Env, Fetcher } from "./types";

export const periodDays = { "24h": 1, "7d": 7, "30d": 30 } as const;
const publicHost = "fuelshift.pages.dev";
const cf = "https://api.cloudflare.com/client/v4";
const id = (value: string | undefined) =>
  Boolean(value && /^[a-f0-9]{32}$/.test(value));
const panels = {
  pages: "requestPath",
  countries: "countryName",
  devices: "deviceType",
  browsers: "userAgentBrowser",
  referrers: "refererHost",
} as const;
function bad(): never {
  throw new SourceError("La fuente devolvió un formato inesperado.");
}
function count(value: unknown) {
  if (
    typeof value !== "number" &&
    (typeof value !== "string" || !/^\d+(?:\.\d+)?$/.test(value))
  )
    bad();
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : bad();
}
async function post(
  network: Fetcher,
  url: string,
  token: string,
  body: string,
  mime: string,
) {
  const res = await network(url, {
    method: "POST",
    body,
    headers: { Authorization: "Bearer " + token, "Content-Type": mime },
    redirect: "error",
    signal: AbortSignal.timeout(6000),
  });
  if (!res.ok) {
    await res.body?.cancel();
    upstreamStatus(res.status);
  }
  return readJson(res, 192 * 1024);
}
function displayLabel(type: keyof typeof panels, raw: unknown): string {
  if (typeof raw !== "string") bad();
  if (type === "pages") {
    const path = raw.split(/[?#]/, 1)[0];
    return /^\/(?:[a-z0-9-]+\/)*[a-z0-9-]*\/?$/.test(path) && path.length <= 160
      ? path
      : "Otras páginas";
  }
  if (type === "referrers") {
    if (!raw) return "Sin referente";
    return /^(?=.{1,190}$)(?:[a-z0-9-]+\.)+[a-z]{2,63}$/i.test(raw)
      ? raw.toLowerCase()
      : "Otros orígenes";
  }
  return raw.trim().slice(0, 80) || "Sin clasificar";
}
export async function analytics(
  env: Env,
  period: Period,
  now: number,
  network: Fetcher,
): Promise<Analytics> {
  const checkedAt = new Date(now).toISOString();
  const filter = {
    datetime_geq: new Date(now - periodDays[period] * 86400000).toISOString(),
    datetime_lt: checkedAt,
    siteTag: env.RUM_SITE_TAG,
    requestHost: publicHost,
  };
  async function rum(
    vitals: boolean,
    selection: string,
    order: string,
    limit: number,
  ) {
    if (!id(env.CF_ACCOUNT_ID) || !id(env.RUM_SITE_TAG) || !env.RUM_READ_TOKEN)
      throw new SourceError("Falta configurar la lectura de Web Analytics.");
    const node = vitals
      ? "rumWebVitalsEventsAdaptiveGroups"
      : "rumPageloadEventsAdaptiveGroups";
    const filterType = vitals
      ? "AccountRumWebVitalsEventsAdaptiveGroupsFilter_InputObject"
      : "AccountRumPageloadEventsAdaptiveGroupsFilter_InputObject";
    const query =
      "query AdminRum($account: string!, $filter: " +
      filterType +
      "!) { viewer { accounts(filter: {accountTag: $account}) { rows: " +
      node +
      "(filter: $filter, limit: " +
      limit +
      order +
      ") { " +
      selection +
      " } } } }";
    const json = await post(
      network,
      cf + "/graphql",
      env.RUM_READ_TOKEN,
      JSON.stringify({
        query,
        variables: { account: env.CF_ACCOUNT_ID, filter },
      }),
      "application/json",
    );
    if (!record(json)) bad();
    if (Array.isArray(json.errors) && json.errors.length)
      throw new SourceError(
        "Cloudflare no permite completar esta consulta RUM para el sitio y periodo. Revisa permisos, ventana y cuota.",
      );
    const data = json.data;
    if (
      !record(data) ||
      !record(data.viewer) ||
      !Array.isArray(data.viewer.accounts) ||
      data.viewer.accounts.length !== 1
    )
      throw new SourceError(
        "La cuenta RUM no está disponible para este token.",
      );
    const account: unknown = data.viewer.accounts[0];
    if (
      !record(account) ||
      !Array.isArray(account.rows) ||
      account.rows.length > limit ||
      !account.rows.every(record)
    )
      bad();
    return account.rows as Record<string, unknown>[];
  }
  const traffic = source(async (): Promise<Traffic> => {
    const bucket = period === "24h" ? "datetimeHour" : "date";
    const rows = await rum(
      false,
      "count sum { visits } dimensions { bucket: " + bucket + " }",
      ", orderBy: [" + bucket + "_ASC]",
      32,
    );
    const trend = rows.map((row) => {
      if (
        !record(row.dimensions) ||
        !record(row.sum) ||
        typeof row.dimensions.bucket !== "string" ||
        !Number.isFinite(Date.parse(row.dimensions.bucket))
      )
        bad();
      return {
        date: row.dimensions.bucket,
        visits: count(row.sum.visits),
        views: count(row.count),
      };
    });
    return {
      views: trend.reduce((n, r) => n + r.views, 0),
      visits: trend.reduce((n, r) => n + r.visits, 0),
      trend,
    };
  });
  const rank = (key: keyof typeof panels) =>
    source(async (): Promise<Ranked[]> => {
      const rows = await rum(
        false,
        "count dimensions { label: " + panels[key] + " }",
        ", orderBy: [count_DESC]",
        10,
      );
      const grouped = new Map<string, number>();
      for (const row of rows) {
        if (!record(row.dimensions)) bad();
        const label = displayLabel(key, row.dimensions.label);
        grouped.set(label, (grouped.get(label) ?? 0) + count(row.count));
      }
      return [...grouped]
        .map(([label, value]) => ({ label, value }))
        .sort((a, b) => b.value - a.value);
    });
  const vitals = source(async () => {
    const rows = await rum(
      true,
      "quantiles { lcp: largestContentfulPaintP75 inp: interactionToNextPaintP75 cls: cumulativeLayoutShiftP75 }",
      "",
      1,
    );
    const q = rows.length
      ? rows[0].quantiles
      : { lcp: null, inp: null, cls: null };
    if (!record(q)) bad();
    const metric = (v: unknown, scale: number) =>
      v === null || (typeof v === "number" && v < 0) ? null : count(v) / scale;
    return {
      lcpMs: metric(q.lcp, 1000),
      inpMs: metric(q.inp, 1000),
      cls: metric(q.cls, 1),
    };
  });
  async function engine(select: string, where: string, limit: number) {
    if (!id(env.CF_ACCOUNT_ID) || !env.EVENTS_READ_TOKEN)
      throw new SourceError("Falta configurar la lectura de Analytics Engine.");
    const body = await post(
      network,
      cf + "/accounts/" + env.CF_ACCOUNT_ID + "/analytics_engine/sql",
      env.EVENTS_READ_TOKEN,
      `SELECT ${select}, SUM(_sample_interval * double1) AS count FROM fuelshift_events WHERE timestamp >= NOW() - INTERVAL '${periodDays[period]}' DAY AND ${where} ORDER BY count DESC LIMIT ${limit} FORMAT JSON`,
      "text/plain",
    );
    if (!record(body) || !Array.isArray(body.data) || body.data.length > limit)
      bad();
    return body.data as unknown[];
  }
  const events = source(async () => {
    // El catálogo limita las combinaciones a menos de 200, incluso con las cinco páginas.
    const rows = await engine(
      "blob1 AS event, blob2 AS page, blob3 AS detail",
      "blob1 != 'visit_country' GROUP BY blob1, blob2, blob3",
      250,
    );
    return rows.map((r) => {
      if (!record(r)) bad();
      const event = parseAnalyticsEvent({
        event: r.event,
        page: r.page,
        detail: r.detail,
      });
      if (!event) bad();
      return { ...event, count: count(r.count) };
    });
  });
  const visitCountries = () =>
    source(async (): Promise<Ranked[]> => {
      const rows = await engine(
        "blob3 AS country",
        "blob1 = 'visit_country' GROUP BY blob3",
        10,
      );
      return rows.map((r) => {
        if (
          !record(r) ||
          typeof r.country !== "string" ||
          !/^[A-Z]{2}$/.test(r.country)
        )
          bad();
        return { label: r.country, value: count(r.count) };
      });
    });
  // Mantener margen bajo el límite de seis conexiones pendientes de Workers.
  const [t, p, c, v, e] = await Promise.all([
    traffic,
    rank("pages"),
    rank("countries"),
    vitals,
    events,
  ]);
  const [d, b, r, vc] = await Promise.all([
    rank("devices"),
    rank("browsers"),
    rank("referrers"),
    visitCountries(),
  ]);
  return {
    period,
    checkedAt,
    traffic: t,
    pages: p,
    countries: c,
    devices: d,
    browsers: b,
    referrers: r,
    vitals: v,
    visitCountries: vc,
    events: e,
  };
}
