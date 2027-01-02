import type { Page, Route } from "@playwright/test";

// Simulación del Worker de rutas para las pruebas E2E. Nunca se consulta a
// Geoapify: el build de pruebas apunta a un dominio reservado (.test) y todo
// lo demás que parezca un servicio de rutas se aborta.
//
// Las cifras son deterministas y coherentes entre sí: el trazado sigue la A-2
// (Madrid → Zaragoza → Barcelona) y los tramos a cada gasolinera se calculan
// sobre ese trazado más el doble de su separación, como haría un desvío real.
// Admite el contrato de la ADR 0008 (`vias` con `legs` por tramo) y, con
// `legacyWorker`, el Worker anterior, que rechaza `vias` con 400 sin coste.

export const ROUTING_URL = "https://rutas.e2e.test";

type Point = { latitude: number; longitude: number };

/** Municipios de la A-2, en orden, para un trazado verosímil. */
const A2: Point[] = [
  [40.4168, -3.7038],
  [40.4818, -3.3643],
  [40.6326, -3.166],
  [40.7426, -3.0306],
  [40.9, -2.75],
  [41.0346, -2.4662],
  [41.1722, -2.434],
  [41.2155, -2.2738],
  [41.3312, -1.793],
  [41.3535, -1.6432],
  [41.4787, -1.3767],
  [41.5806, -1.1189],
  [41.6488, -0.8891],
  [41.4985, -0.1541],
  [41.5222, 0.3489],
  [41.6176, 0.62],
  [41.6703, 1.2717],
  [41.5791, 1.6172],
  [41.4744, 1.9305],
  [41.3874, 2.1686],
].map(([latitude, longitude]) => ({ latitude, longitude }));

export const PLACES = {
  madrid: { label: "Madrid, Comunidad de Madrid, España", ...A2[0] },
  barcelona: { label: "Barcelona, Cataluña, España", ...A2[A2.length - 1] },
  zaragoza: { label: "Zaragoza, Aragón, España", ...A2[12] },
};

function haversine(a: Point, b: Point): number {
  const radians = (value: number) => (value * Math.PI) / 180;
  const dLat = radians(b.latitude - a.latitude);
  const dLon = radians(b.longitude - a.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(radians(a.latitude)) *
      Math.cos(radians(b.latitude)) *
      Math.sin(dLon / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
}

/** Trazado denso (un punto cada ~2 km) entre dos extremos de la A-2. */
function corridor(start: Point, end: Point): Point[] {
  const nearest = (point: Point) =>
    A2.reduce(
      (best, candidate, index) =>
        haversine(point, candidate) < haversine(point, A2[best]) ? index : best,
      0,
    );
  const from = nearest(start);
  const to = nearest(end);
  const step = from <= to ? 1 : -1;
  const anchors = [start];
  for (let index = from + step; index !== to; index += step) {
    anchors.push(A2[index]);
  }
  anchors.push(end);
  const dense: Point[] = [anchors[0]];
  for (let index = 1; index < anchors.length; index += 1) {
    const a = anchors[index - 1];
    const b = anchors[index];
    const pieces = Math.max(1, Math.round(haversine(a, b) / 2000));
    for (let piece = 1; piece <= pieces; piece += 1) {
      const t = piece / pieces;
      dense.push({
        latitude: a.latitude + (b.latitude - a.latitude) * t,
        longitude: a.longitude + (b.longitude - a.longitude) * t,
      });
    }
  }
  return dense;
}

function cumulative(points: Point[]): number[] {
  const distances = [0];
  for (let index = 1; index < points.length; index += 1) {
    distances.push(
      distances[index - 1] + haversine(points[index - 1], points[index]),
    );
  }
  return distances;
}

/** 95 km/h de media en carretera; las cifras son ilustrativas pero coherentes. */
const seconds = (meters: number) => Math.round(meters / 26.4);

export type RoutingScenario =
  | "ok"
  | "quota"
  | "rate-limited"
  | "no-route"
  | "unavailable"
  | "disabled";

export interface RoutingMockLog {
  route: number;
  legs: number;
  autocomplete: number;
  /** Rutas con `vias` (confirmaciones de itinerarios de dos o más paradas). */
  itinerary: number;
}

const ERRORS: Record<
  Exclude<RoutingScenario, "ok">,
  { status: number; error: string }
> = {
  quota: { status: 429, error: "quota" },
  "rate-limited": { status: 429, error: "rate-limited" },
  "no-route": { status: 422, error: "no-route" },
  unavailable: { status: 503, error: "unavailable" },
  disabled: { status: 503, error: "disabled" },
};

/** Responde salvo que la página ya haya cancelado la petición. */
const json = (route: Route, status: number, body: unknown) =>
  route
    .fulfill({
      status,
      contentType: "application/json",
      headers: { "Access-Control-Allow-Origin": "*" },
      body: JSON.stringify(body),
    })
    .catch(() => undefined);

export interface RoutingMockOptions {
  scenario?: RoutingScenario;
  delayMs?: number;
  /** Fallo solo al confirmar un itinerario (rutas con `via` o `vias`). */
  validationScenario?: Exclude<RoutingScenario, "ok">;
  /** Worker anterior a la ADR 0008: sin `legs` y `vias` rechazado con 400. */
  legacyWorker?: boolean;
  /** Créditos de la matriz agotados: la ruta responde y los tramos no. */
  legsQuota?: boolean;
}

export async function mockRouting(
  page: Page,
  options: RoutingMockOptions = {},
): Promise<RoutingMockLog> {
  const log: RoutingMockLog = {
    route: 0,
    legs: 0,
    autocomplete: 0,
    itinerary: 0,
  };
  const scenario = options.scenario ?? "ok";

  // Defensa adicional: cualquier servicio real de rutas queda bloqueado.
  await page.route(/workers\.dev|geoapify\.com/, (route) => route.abort());

  await page.route(`${ROUTING_URL}/**`, async (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") {
      return route.fulfill({
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, POST",
          "Access-Control-Allow-Headers": "Content-Type",
        },
      });
    }
    const url = new URL(request.url());
    if (options.delayMs) {
      await new Promise((resolve) => setTimeout(resolve, options.delayMs));
    }

    if (url.pathname === "/v1/autocomplete") {
      log.autocomplete += 1;
      const text = (url.searchParams.get("text") ?? "").toLowerCase();
      const results = Object.values(PLACES)
        .filter((place) => place.label.toLowerCase().includes(text))
        .map(({ label, latitude, longitude }) => ({
          label,
          latitude,
          longitude,
        }));
      return json(route, 200, { results });
    }

    if (scenario !== "ok") {
      if (url.pathname === "/v1/route") log.route += 1;
      if (url.pathname === "/v1/legs") log.legs += 1;
      const { status, error } = ERRORS[scenario];
      return json(route, status, { error, message: error });
    }

    if (options.legsQuota && url.pathname === "/v1/legs") {
      log.legs += 1;
      return json(route, 503, { error: "quota", message: "quota" });
    }

    const body = request.postDataJSON() as {
      start: Point;
      end: Point;
      via?: Point;
      vias?: Point[];
      locations?: Point[];
    };
    const stops = body.vias ?? (body.via ? [body.via] : []);
    if (url.pathname === "/v1/route" && stops.length > 0) {
      if (body.vias) log.itinerary += 1;
      if (body.vias && options.legacyWorker) {
        log.route += 1;
        return json(route, 400, {
          error: "invalid-request",
          message: "invalid-request",
        });
      }
      if (options.validationScenario) {
        log.route += 1;
        const { status, error } = ERRORS[options.validationScenario];
        return json(route, status, { error, message: error });
      }
    }
    const computedAt = new Date().toISOString();

    const line = corridor(body.start, body.end);
    const along = cumulative(line);
    const total = along.at(-1)!;
    /** Punto del trazado más próximo y acceso por carretera (separación × 1,4). */
    const attach = (location: Point) => {
      let best = 0;
      for (let index = 1; index < line.length; index += 1) {
        if (haversine(location, line[index]) < haversine(location, line[best]))
          best = index;
      }
      return { best, access: haversine(location, line[best]) * 1.4 };
    };

    if (url.pathname === "/v1/route") {
      log.route += 1;
      if (stops.length === 0) {
        const leg = {
          distanceMeters: Math.round(total),
          durationSeconds: seconds(total),
        };
        return json(route, 200, {
          provider: "geoapify",
          computedAt,
          leg,
          ...(options.legacyWorker ? {} : { legs: [leg] }),
          geometry: line,
        });
      }
      // Con paradas: mismo trazado, con desvío de ida y vuelta a cada
      // gasolinera. Cada tramo coincide con los de /v1/legs (acceso más
      // recorrido por el trazado), como exige el planificador.
      const attached = stops
        .map((point) => ({ point, ...attach(point) }))
        .sort((a, b) => a.best - b.best);
      const legs = [];
      let previous = { best: 0, access: 0 };
      for (const stop of attached) {
        const meters =
          previous.access +
          along[stop.best] -
          along[previous.best] +
          stop.access;
        legs.push({
          distanceMeters: Math.round(meters),
          durationSeconds: seconds(meters) + 60,
        });
        previous = stop;
      }
      const last = previous.access + total - along[previous.best];
      legs.push({
        distanceMeters: Math.round(last),
        durationSeconds: seconds(last) + 60,
      });
      const geometry: Point[] = [];
      let from = 0;
      for (const stop of attached) {
        geometry.push(...line.slice(from, stop.best + 1), stop.point);
        from = stop.best;
      }
      geometry.push(...line.slice(from));
      return json(route, 200, {
        provider: "geoapify",
        computedAt,
        leg: {
          distanceMeters: legs.reduce(
            (sum, leg) => sum + leg.distanceMeters,
            0,
          ),
          durationSeconds: legs.reduce(
            (sum, leg) => sum + leg.durationSeconds,
            0,
          ),
        },
        ...(options.legacyWorker ? {} : { legs }),
        geometry,
      });
    }

    if (url.pathname === "/v1/legs") {
      log.legs += 1;
      const toStation = [];
      const fromStation = [];
      for (const location of body.locations ?? []) {
        const { best, access } = attach(location);
        const to = along[best] + access;
        const from = total - along[best] + access;
        toStation.push({
          distanceMeters: Math.round(to),
          durationSeconds: seconds(to) + 60,
        });
        fromStation.push({
          distanceMeters: Math.round(from),
          durationSeconds: seconds(from) + 60,
        });
      }
      return json(route, 200, {
        provider: "geoapify",
        computedAt,
        toStation,
        fromStation,
      });
    }

    return json(route, 404, { error: "not-found", message: "not-found" });
  });
  return log;
}
