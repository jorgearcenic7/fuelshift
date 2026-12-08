import type { BrowserContext, Route } from "@playwright/test";

import { PLACES, ROUTING_URL } from "./routing-mock";

type Point = { latitude: number; longitude: number };
const start = PLACES.madrid;
const end = PLACES.barcelona;
const pointAt = (fraction: number): Point => ({
  latitude: start.latitude + (end.latitude - start.latitude) * fraction,
  longitude: start.longitude + (end.longitude - start.longitude) * fraction,
});

const generation = "e2e6000000000000000a";
const defaultFixtures = [
  {
    id: "E2E-CARGA-A",
    name: "Recarga sintética Norte",
    point: pointAt(0.3),
    power: 150,
  },
  // Instalación distinta a menos de 100 m: no debe compartir su confirmación.
  {
    id: "E2E-CARGA-B",
    name: "Recarga sintética Sur",
    point: { ...pointAt(0.3), latitude: pointAt(0.3).latitude + 0.0004 },
    power: 120,
  },
  {
    id: "E2E-CARGA-C",
    name: "Recarga sintética Este",
    point: pointAt(0.66),
    power: 150,
  },
];

export interface ElectricMockLog {
  catalog: number;
  route: number;
  legs: number;
  confirmations: string[][];
  blocked: string[];
  serialization: { path: string; milliseconds: number; bytes: number }[];
  fulfillment: { path: string; milliseconds: number }[];
  errors: string[];
}

/** Todas las respuestas, incluidas las del Web Worker, se interceptan en contexto. */
export async function mockElectricRouting(
  context: BrowserContext,
  options: {
    catalogError?: boolean;
    catalogDelayMs?: number;
    catalogSize?: number;
    quota?: boolean;
  } = {},
): Promise<ElectricMockLog> {
  const extraSites = Math.max(
    0,
    (options.catalogSize ?? 3) - defaultFixtures.length,
  );
  const fixtures = [
    ...defaultFixtures,
    ...Array.from({ length: extraSites }, (_, index) => ({
      id: `E2E-ESCALA-${String(index).padStart(5, "0")}`,
      name: `Instalación sintética ${index + 1}`,
      point: pointAt(0.07 + (0.86 * index) / Math.max(1, extraSites - 1)),
      power: 150,
    })),
  ];
  const log: ElectricMockLog = {
    catalog: 0,
    route: 0,
    legs: 0,
    confirmations: [],
    blocked: [],
    serialization: [],
    fulfillment: [],
    errors: [],
  };
  const json = async (route: Route, body: unknown, status = 200) => {
    const path = new URL(route.request().url()).pathname;
    const serializationStart = performance.now();
    const serialized = JSON.stringify(body);
    log.serialization.push({
      path,
      milliseconds: performance.now() - serializationStart,
      bytes: Buffer.byteLength(serialized),
    });
    const fulfillmentStart = performance.now();
    try {
      await route.fulfill({
        status,
        contentType: "application/json",
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Timing-Allow-Origin": "*",
        },
        body: serialized,
      });
    } catch (error) {
      // Solo se tolera la cancelación acreditada por el navegador. Cualquier
      // otro fallo de la simulación se conserva y hace fallar la prueba.
      if (!route.request().failure()) {
        log.errors.push(String(error));
        throw error;
      }
    } finally {
      log.fulfillment.push({
        path,
        milliseconds: performance.now() - fulfillmentStart,
      });
    }
  };
  const progress = (point: Point) =>
    (point.longitude - start.longitude) / (end.longitude - start.longitude);
  const leg = (a: Point, b: Point) => {
    const distanceMeters = Math.round(
      Math.abs(progress(b) - progress(a)) * 600_000,
    );
    return { distanceMeters, durationSeconds: Math.round(distanceMeters / 27) };
  };
  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname.startsWith("/data/recarga/")) {
      log.catalog += 1;
      if (options.catalogDelayMs)
        await new Promise((resolve) =>
          setTimeout(resolve, options.catalogDelayMs),
        );
      if (options.catalogError)
        return json(route, { error: "fixture-error" }, 503);
      if (url.pathname.endsWith("index.json"))
        return json(route, {
          schema_version: "1.2.0",
          generation,
          retrieved_at: "2026-12-08T08:00:00Z",
          site_count: fixtures.length,
          operators: ["Operador sintético"],
          municipalities: ["Municipio de pruebas"],
          standards: ["IEC_62196_T2_COMBO"],
          power_types: ["DC"],
          provinces: [
            {
              id: "28",
              name: "Provincia de pruebas",
              file: "provinces/28.json",
              site_count: fixtures.length,
            },
          ],
          sites: fixtures.map((site) => [
            site.id,
            "28",
            site.point.latitude,
            site.point.longitude,
            site.name,
            0,
            0,
            "Dirección de pruebas",
            1,
            [[0, 0, site.power, 1, 0, "consistent"]],
          ]),
        });
      return json(route, {
        schema_version: "1.2.0",
        generation,
        province: { id: "28", name: "Provincia de pruebas" },
        sites: fixtures.map((site) => ({
          id: site.id,
          name: site.name,
          location: site.point,
          municipality: "Municipio de pruebas",
          address: "Dirección de pruebas",
          operator: { code: "ES*E2E", name: "Operador sintético" },
          opening_hours: { kind: "unknown", periods: [] },
          evses: [
            {
              id: `ES*E2E*${site.id}`,
              accessible: true,
              capabilities: [],
              updated_at_local: "2026-12-07T10:00:00",
              connectors: [
                {
                  id: "1",
                  standard: "IEC_62196_T2_COMBO",
                  format: "CABLE",
                  power_type: "DC",
                  max_power_kw: String(site.power),
                  max_voltage_v: 1000,
                  max_amperage_a: "200",
                  power_inconsistent: false,
                  power_consistency: "consistent",
                },
              ],
            },
          ],
        })),
      });
    }
    if (url.origin === ROUTING_URL) {
      if (request.method() === "OPTIONS")
        return route.fulfill({
          status: 204,
          headers: {
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Methods": "GET, POST",
            "Access-Control-Allow-Headers": "Content-Type",
          },
        });
      if (url.pathname === "/v1/autocomplete") {
        const search = (url.searchParams.get("text") ?? "").toLowerCase();
        return json(route, {
          results: Object.values(PLACES).filter((place) =>
            place.label.toLowerCase().includes(search),
          ),
        });
      }
      if (options.quota)
        return json(route, { error: "quota", message: "quota" }, 429);
      const body = request.postDataJSON() as {
        start: Point;
        end: Point;
        via?: Point;
        vias?: Point[];
        locations?: Point[];
      };
      const base = { provider: "geoapify", computedAt: "2026-12-08T08:00:00Z" };
      if (url.pathname === "/v1/legs") {
        log.legs += 1;
        return json(route, {
          ...base,
          toStation: body.locations!.map((point) => leg(body.start, point)),
          fromStation: body.locations!.map((point) => leg(point, body.end)),
        });
      }
      log.route += 1;
      const vias = body.vias ?? (body.via ? [body.via] : []);
      if (vias.length)
        log.confirmations.push(
          vias.map(
            (point) =>
              fixtures.find(
                (site) =>
                  site.point.latitude === point.latitude &&
                  site.point.longitude === point.longitude,
              )?.id ?? "UNKNOWN",
          ),
        );
      const points = [body.start, ...vias, body.end];
      const legs = points
        .slice(1)
        .map((point, index) => leg(points[index], point));
      const geometry = points.flatMap((point, index) =>
        index === 0
          ? [point]
          : Array.from({ length: 60 }, (_, part) => ({
              latitude:
                points[index - 1].latitude +
                ((point.latitude - points[index - 1].latitude) * (part + 1)) /
                  60,
              longitude:
                points[index - 1].longitude +
                ((point.longitude - points[index - 1].longitude) * (part + 1)) /
                  60,
            })),
      );
      return json(route, {
        ...base,
        legs,
        geometry,
        leg: {
          distanceMeters: legs.reduce(
            (sum, item) => sum + item.distanceMeters,
            0,
          ),
          durationSeconds: legs.reduce(
            (sum, item) => sum + item.durationSeconds,
            0,
          ),
        },
      });
    }
    if (url.hostname === "127.0.0.1" || url.hostname === "localhost")
      return route.continue();
    // Estilo cartográfico local de pruebas: ninguna tesela ni API remota.
    if (
      url.hostname === "tiles.openfreemap.org" &&
      url.pathname.includes("styles/")
    )
      return json(route, {
        version: 8,
        sources: {},
        layers: [
          {
            id: "background",
            type: "background",
            paint: { "background-color": "#eef2f6" },
          },
        ],
      });
    log.blocked.push(url.origin);
    return route.abort();
  });
  return log;
}
