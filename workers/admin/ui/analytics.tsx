import { useState } from "react";
import type { Analytics, Period, Ranked, Source, Traffic } from "../contract";
import type { ANALYTICS_DETAILS } from "../../../src/domain/analytics";
import { useResource } from "./api";
import {
  Available,
  Empty,
  fraction,
  Heading,
  Loaded,
  number,
  Panel,
  Refresh,
  Time,
} from "./view";

type EventRow = Extract<Analytics["events"], { ok: true }>["data"][number];
const eventLabels: Record<keyof typeof ANALYTICS_DETAILS, string> = {
  page_view: "Vista comunicada",
  visit_source: "Procedencia de la visita",
  visit_device: "Dispositivo de la visita",
  filter_used: "Filtros",
  search_empty: "Búsqueda sin resultados",
  plan_completed: "Plan calculado",
  strategy_selected: "Estrategia elegida",
  comparison_used: "Comparador",
  functional_error: "Error funcional",
  feedback_used: "Sugerencias",
};
const detailLabels: Record<string, string> = {
  shown: "Visualización",
  direct: "Directo",
  google: "Google",
  search: "Otro buscador",
  social: "Redes sociales",
  other: "Otra web",
  mobile: "Móvil",
  tablet: "Tableta",
  desktop: "Ordenador",
  fuel: "Carburante",
  brand: "Marca",
  price: "Precio",
  sort: "Orden",
  charging: "Recarga",
  layers: "Capas",
  reset: "Restablecer",
  stations: "Gasolineras",
  address: "Dirección",
  electric: "Eléctrico",
  refuel: "Repostaje",
  fastest: "Más rápida",
  balanced: "Equilibrada",
  cheapest: "Más económica",
  updated: "Cálculo actualizado",
  data: "Datos",
  routing: "Rutas",
  geocoding: "Geocodificación",
  planning: "Planificación",
  feedback: "Sugerencias",
  map: "Mapa",
  opened: "Formulario abierto",
  submitted: "Formulario enviado",
  failed: "Envío fallido",
};
const pageLabels: Record<string, string> = {
  mapa: "Mapa",
  rutas: "Rutas",
  comparador: "Comparador",
  estadisticas: "Estadísticas",
  otra: "Otra",
};

export function eventName(event: string) {
  return Object.hasOwn(eventLabels, event)
    ? eventLabels[event as keyof typeof eventLabels]
    : event;
}
export function activityTotals(rows: EventRow[]): Ranked[] {
  const totals = new Map<string, number>();
  for (const row of rows) {
    if (
      [
        "functional_error",
        "page_view",
        "visit_source",
        "visit_device",
      ].includes(row.event)
    )
      continue;
    const label = eventName(row.event);
    totals.set(label, (totals.get(label) ?? 0) + row.count);
  }
  return Array.from(totals, ([label, value]) => ({ label, value })).sort(
    (a, b) => b.value - a.value,
  );
}
export function Ranking({
  rows,
  empty = "Sin observaciones en este periodo.",
}: {
  rows: Ranked[];
  empty?: string;
}) {
  if (!rows.length) return <Empty>{empty}</Empty>;
  const max = Math.max(...rows.map((row) => row.value), 1);
  return (
    <ol className="ranking">
      {rows.map(({ label, value }) => (
        <li key={label}>
          <div>
            <span className="break-anywhere">{label}</span>
            <strong>{number(value)}</strong>
          </div>
          <svg
            viewBox="0 0 100 3"
            preserveAspectRatio="none"
            aria-hidden="true"
            focusable="false"
          >
            <rect width="100" height="3" rx="1" className="rank-track" />
            <rect
              width={(100 * value) / max}
              height="3"
              rx="1"
              className="rank-fill"
            />
          </svg>
        </li>
      ))}
    </ol>
  );
}

const periods: Record<Period, string> = {
  "24h": "24 horas",
  "7d": "7 días",
  "30d": "30 días",
};
function bucketDate(raw: string, period: Period) {
  const date = new Date(raw);
  if (!Number.isFinite(date.getTime())) return raw;
  return new Intl.DateTimeFormat("es-ES", {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
    ...(period === "24h"
      ? ({ hour: "2-digit", minute: "2-digit" } as const)
      : {}),
  }).format(date);
}

function Trend({ items, period }: { items: Traffic["trend"]; period: Period }) {
  if (!items.length)
    return <Empty>Sin observaciones temporales en este periodo.</Empty>;
  const data = [...items].sort(
    (a, b) => Date.parse(a.date) - Date.parse(b.date),
  );
  const max = Math.max(
    1,
    ...data.map((row) => Math.max(row.visits, row.views)),
  );
  const start = Date.parse(data[0].date);
  const end = Date.parse(data[data.length - 1].date);
  const step = period === "24h" ? 3_600_000 : 86_400_000;
  const span = Math.max(step, end - start + step);
  const width = Math.min(20, ((484 * step) / span) * 0.32);
  return (
    <>
      <div className="chart-legend">
        <span>
          <i className="views-dot" />
          Páginas vistas
        </span>
        <span>
          <i className="visits-dot" />
          Visitas
        </span>
      </div>
      <svg
        viewBox="0 0 546 134"
        className="traffic-chart"
        role="img"
        aria-label="Evolución de páginas vistas y visitas. Cifras disponibles en la tabla."
      >
        {[0, 0.5, 1].map((ratio) => (
          <g key={ratio}>
            <line
              x1="52"
              x2="540"
              y1={116 - ratio * 97}
              y2={116 - ratio * 97}
              className="chart-rule"
            />
            <text x="44" y={120 - ratio * 97} textAnchor="end">
              {number(Math.round(max * ratio))}
            </text>
          </g>
        ))}
        {data.map((row) => {
          const x =
            56 + (480 * (Date.parse(row.date) - start + step / 2)) / span;
          return (
            <g key={row.date}>
              <rect
                x={x - width}
                y={116 - (97 * row.views) / max}
                width={width}
                height={(97 * row.views) / max}
                className="views-bar"
              />
              <rect
                x={x}
                y={116 - (97 * row.visits) / max}
                width={width}
                height={(97 * row.visits) / max}
                className="visits-bar"
              />
            </g>
          );
        })}
      </svg>
      <div className="chart-axis">
        <span>{bucketDate(data[0].date, period)}</span>
        <span>{bucketDate(data[data.length - 1].date, period)}</span>
      </div>
      <details className="chart-table">
        <summary>Ver datos de la gráfica</summary>
        <div className="table-scroll">
          <table>
            <caption className="sr-only">Evolución en UTC</caption>
            <thead>
              <tr>
                <th scope="col">Fecha (UTC)</th>
                <th scope="col">Páginas vistas</th>
                <th scope="col">Visitas</th>
              </tr>
            </thead>
            <tbody>
              {data.map((row) => (
                <tr key={row.date}>
                  <th scope="row">{bucketDate(row.date, period)}</th>
                  <td>{number(row.views)}</td>
                  <td>{number(row.visits)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </>
  );
}

function EventTable({ rows, errors }: { rows: EventRow[]; errors?: boolean }) {
  const filtered = rows.filter(
    (row) => (row.event === "functional_error") === Boolean(errors),
  );
  if (!filtered.length)
    return (
      <Empty>
        {errors
          ? "Sin errores funcionales registrados en este periodo."
          : "Sin eventos registrados en este periodo."}
      </Empty>
    );
  return (
    <div className="table-scroll">
      <table className="events">
        <caption className="sr-only">
          {errors
            ? "Errores funcionales estimados"
            : "Eventos estimados por página y detalle"}
        </caption>
        <thead>
          <tr>
            {!errors && <th scope="col">Evento</th>}
            <th scope="col">Página</th>
            <th scope="col">{errors ? "Clase de error" : "Detalle"}</th>
            <th scope="col" className="right">
              Recuento
            </th>
          </tr>
        </thead>
        <tbody>
          {filtered.map((row) => (
            <tr key={`${row.event}/${row.page}/${row.detail}`}>
              {!errors && <th scope="row">{eventName(row.event)}</th>}
              <td>{pageLabels[row.page] ?? row.page}</td>
              <td>{detailLabels[row.detail] ?? row.detail}</td>
              <td className="right">{number(row.count)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Suma de todas las páginas por el campo indicado. */
export function totalsBy(
  rows: EventRow[],
  event: string,
  key: "page" | "detail",
): Ranked[] {
  const labels = key === "page" ? pageLabels : detailLabels;
  const totals = new Map<string, number>();
  for (const row of rows)
    if (row.event === event) {
      const label = labels[row[key]] ?? row[key];
      totals.set(label, (totals.get(label) ?? 0) + row.count);
    }
  return Array.from(totals, ([label, value]) => ({ label, value })).sort(
    (a, b) => b.value - a.value,
  );
}

const countryNames = new Intl.DisplayNames("es", { type: "region" });
export const countryName = (code: string) =>
  code === "XX" ? "Desconocido" : (countryNames.of(code) ?? code);

function OwnCounts({ data }: { data: Analytics }) {
  const groups = [
    ["Páginas vistas por sección", "page_view", "page"],
    ["Procedencia de las visitas", "visit_source", "detail"],
    ["Dispositivos de las visitas", "visit_device", "detail"],
  ] as const;
  const note = "Contador propio · Todas las visitas salvo rechazo, DNT o GPC";
  return (
    <div className="panel-grid">
      {groups.map(([name, event, key]) => (
        <Panel key={name} title={name}>
          <p className="source">{note}</p>
          <Available source={data.events}>
            {(rows) => <Ranking rows={totalsBy(rows, event, key)} />}
          </Available>
        </Panel>
      ))}
      <Panel title="Países de las visitas">
        <p className="source">{note}</p>
        <Available source={data.visitCountries}>
          {(rows) => (
            <Ranking
              rows={rows.map(({ label, value }) => ({
                label: countryName(label),
                value,
              }))}
            />
          )}
        </Available>
      </Panel>
    </div>
  );
}

function Rankings({ data }: { data: Analytics }) {
  const groups: [string, Source<Ranked[]>][] = [
    ["Páginas más consultadas", data.pages],
    ["Países de procedencia", data.countries],
    ["Dispositivos", data.devices],
    ["Navegadores", data.browsers],
    ["Referentes de tráfico", data.referrers],
  ];
  return (
    <div className="panel-grid">
      {groups.map(([name, source]) => (
        <Panel key={name} title={name}>
          <p className="source">Web Analytics · Solo quien pulsa «Aceptar»</p>
          <Available source={source}>
            {(rows) => <Ranking rows={rows} />}
          </Available>
        </Panel>
      ))}
    </div>
  );
}

export function AnalyticsPage({ period }: { period: Period }) {
  const [generation, setGeneration] = useState(0);
  const load = useResource<Analytics>(
    `/api/analytics?period=${period}`,
    generation,
  );
  const refresh = () => setGeneration((n) => n + 1);
  return (
    <>
      <Heading title="Analítica">
        <Refresh action={refresh} />
      </Heading>
      <div className="periods" aria-label="Periodo de analítica" role="group">
        {(Object.keys(periods) as Period[]).map((key) => (
          <a
            key={key}
            href={`#analitica?periodo=${key}`}
            aria-current={period === key ? "true" : undefined}
          >
            {periods[key]}
          </a>
        ))}
      </div>
      <Loaded load={load} retry={refresh}>
        {(data) => (
          <>
            <OwnCounts data={data} />
            <Panel title="Tráfico web">
              <p className="source">
                Cloudflare Web Analytics · Solo quien pulsa «Aceptar»
              </p>
              <Available source={data.traffic}>
                {(traffic) => (
                  <>
                    <dl className="key-metrics">
                      <div>
                        <dt>Visitas</dt>
                        <dd>{number(traffic.visits)}</dd>
                      </div>
                      <div>
                        <dt>Páginas vistas</dt>
                        <dd>{number(traffic.views)}</dd>
                      </div>
                    </dl>
                    <Trend items={traffic.trend} period={period} />
                  </>
                )}
              </Available>
            </Panel>
            <Rankings data={data} />
            <Panel title="Core Web Vitals">
              <p className="source">
                Web Analytics · Percentil 75 de las mediciones disponibles
              </p>
              <Available source={data.vitals}>
                {(v) => (
                  <dl className="key-metrics vitals">
                    <div>
                      <dt>LCP · Contenido principal</dt>
                      <dd>
                        {v.lcpMs === null
                          ? "Sin medida"
                          : `${fraction(v.lcpMs / 1000)} s`}
                      </dd>
                    </div>
                    <div>
                      <dt>INP · Interacción</dt>
                      <dd>
                        {v.inpMs === null
                          ? "Sin medida"
                          : `${number(v.inpMs)} ms`}
                      </dd>
                    </div>
                    <div>
                      <dt>CLS · Estabilidad visual</dt>
                      <dd>
                        {v.cls === null
                          ? "Sin medida"
                          : new Intl.NumberFormat("es-ES", {
                              maximumFractionDigits: 3,
                            }).format(v.cls)}
                      </dd>
                    </div>
                  </dl>
                )}
              </Available>
            </Panel>
            <Panel title="Uso de funcionalidades">
              <p className="source">
                Analytics Engine · Eventos estimados con corrección de muestreo
              </p>
              <Available source={data.events}>
                {(rows) => <EventTable rows={rows} />}
              </Available>
            </Panel>
            <Panel title="Errores funcionales">
              <p className="source">
                Analytics Engine · Recuentos estimados por clase de error
              </p>
              <Available source={data.events}>
                {(rows) => <EventTable rows={rows} errors />}
              </Available>
            </Panel>
            <footer className="section-note">
              <p>
                Web Analytics requiere aceptación; ambos servicios respetan el
                rechazo, DNT y GPC. Un mismo visitante puede generar varias
                visitas y eventos.
              </p>
              <p>
                Consulta del agregado · <Time value={data.checkedAt} />
              </p>
            </footer>
          </>
        )}
      </Loaded>
    </>
  );
}
