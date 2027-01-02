import {
  interleaveNearestAndCheapest,
  type Candidate,
} from "@/domain/refuel/candidates";
import {
  isValidCoordinates,
  isValidTimeline,
  type RoadLeg,
  type RoadRoute,
} from "@/domain/refuel/road-routing";
import {
  distanceInKm,
  getStationPrice,
  type Coordinates,
  type FuelCode,
  type Station,
} from "@/domain/stations";
import type { EdgeSource, PlanningEdge, PlanningGraph } from "./graph";
import { closedOnArrival } from "./opening";
import { FIRST_LEG_FLOOR, FIRST_LEG_MARGIN_KM } from "./first-leg";
import { fuelForDistance, type FuelModel } from "./optimizer";

/**
 * Modelo de corredor: con la ruta directa y dos matrices (origen → estación y
 * estación → destino) se estiman los tramos entre estaciones sin pedir una
 * matriz entre todas ellas, que costaría N × min(N, 10) créditos.
 *
 * Cada estación s se proyecta sobre el trazado en la posición x_s (metros desde
 * el origen, escalados a la distancia de la ruta). Su acceso se descompone en
 *   ida   = d(origen → s) − x_s          vuelta = d(s → destino) − (L − x_s)
 * y el tramo estimado entre dos estaciones i < j es
 *   d(i → j) ≈ vuelta_i + (x_j − x_i) + ida_j,
 * acotado por abajo con la distancia en línea recta. El tiempo se reparte igual
 * con el perfil de tiempo del proveedor (ADR 0016), que refleja el tipo de vía;
 * si no lo hay, se supone velocidad uniforme a lo largo del trazado.
 *
 * Límites:
 * - Origen → estación y estación → destino son datos del proveedor; solo los
 *   tramos entre estaciones son estimados (`source: "estimate"`) y deben
 *   validarse con una ruta completa antes de presentarse como confirmados.
 * - Las rutas a una estación pueden no seguir el trazado base. Si la ida o la
 *   vuelta salen claramente negativas, el acceso contradice el corredor: la
 *   estación se marca como incoherente y solo puede ser parada única (sus dos
 *   tramos son reales), nunca un eslabón de una cadena estimada.
 */

export interface RouteLocation {
  /** Distancia en línea recta al trazado. */
  offsetKm: number;
  /** Posición del punto más cercano, medida sobre la polilínea. */
  alongKm: number;
}

const EARTH_RADIUS_KM = 6371;
const toRadians = (degrees: number) => (degrees * Math.PI) / 180;

export function cumulativeLengthsKm(
  polyline: readonly Coordinates[],
): number[] {
  const lengths = [0];
  for (let i = 1; i < polyline.length; i += 1) {
    lengths.push(lengths[i - 1] + distanceInKm(polyline[i - 1], polyline[i]));
  }
  return lengths;
}

const clampFraction = (value: number) =>
  Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;

/**
 * Tiempo del proveedor desde el origen hasta una fracción del recorrido
 * (0 = origen, 1 = destino), entre 0 y la duración de la ruta. Con perfil de
 * tiempo (ADR 0016) interpola entre los pasos del proveedor; sin él, o si no
 * encaja con el trazado, supone velocidad uniforme.
 */
export function routeTimeProfile(
  route: RoadRoute,
  cumulative: readonly number[] = cumulativeLengthsKm(route.geometry),
): (fraction: number) => number {
  const total = route.leg.durationSeconds;
  const uniform = (fraction: number) => clampFraction(fraction) * total;
  const lengthKm = cumulative[cumulative.length - 1] ?? 0;
  const timeline = route.timeline;
  if (
    !(lengthKm > 0) ||
    cumulative.length !== route.geometry.length ||
    !isValidTimeline(timeline, route.geometry.length)
  ) {
    return uniform;
  }
  const last = timeline[timeline.length - 1].seconds;
  if (!(last > 0)) return uniform;
  // Se escala a la duración de la ruta para no mezclar redondeos del proveedor.
  const xs = timeline.map(({ index }) => cumulative[index] / lengthKm);
  const ys = timeline.map(({ seconds }) => (seconds / last) * total);
  return (fraction) => {
    const f = clampFraction(fraction);
    let low = 0;
    let high = xs.length - 1;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (xs[middle] < f) low = middle + 1;
      else high = middle;
    }
    if (low === 0) return ys[0];
    const span = xs[low] - xs[low - 1];
    const t = span > 0 ? (f - xs[low - 1]) / span : 1;
    return ys[low - 1] + t * (ys[low] - ys[low - 1]);
  };
}

/** Proyección en un plano local centrado en el punto; válida a pocos kilómetros. */
export function locateOnPolyline(
  point: Coordinates,
  polyline: readonly Coordinates[],
  cumulative: readonly number[] = cumulativeLengthsKm(polyline),
): RouteLocation | null {
  if (polyline.length === 0) return null;
  const scaleX = Math.cos(toRadians(point.latitude)) * EARTH_RADIUS_KM;
  const project = ({ latitude, longitude }: Coordinates) => ({
    x: toRadians(longitude - point.longitude) * scaleX,
    y: toRadians(latitude - point.latitude) * EARTH_RADIUS_KM,
  });
  let previous = project(polyline[0]);
  let best: RouteLocation = {
    offsetKm: Math.hypot(previous.x, previous.y),
    alongKm: 0,
  };
  for (let i = 1; i < polyline.length; i += 1) {
    const current = project(polyline[i]);
    const dx = current.x - previous.x;
    const dy = current.y - previous.y;
    const lengthSquared = dx * dx + dy * dy;
    const t =
      lengthSquared === 0
        ? 0
        : Math.min(
            1,
            Math.max(0, -(previous.x * dx + previous.y * dy) / lengthSquared),
          );
    const offset = Math.hypot(previous.x + t * dx, previous.y + t * dy);
    if (offset < best.offsetKm) {
      best = {
        offsetKm: offset,
        alongKm: cumulative[i - 1] + t * (cumulative[i] - cumulative[i - 1]),
      };
    }
    previous = current;
  }
  return best;
}

export interface CorridorCandidate<T extends Station> {
  station: T;
  price: number;
  toStation: RoadLeg | null;
  fromStation: RoadLeg | null;
}

export interface CorridorModel<T extends Station> {
  graph: PlanningGraph;
  /** Alineadas con `graph.nodes`. */
  stations: T[];
  detours: (RoadLeg | null)[];
  alongMeters: number[];
  /** Estaciones sin ruta por carretera: se excluyen, no se aproximan. */
  unreachable: T[];
  /** Acceso incoherente con el trazado: solo admitidas como parada única. */
  inconsistent: string[];
}

/** Holgura para ida o vuelta negativas por redondeo o ajuste del punto a la vía. */
export function inconsistencyToleranceMeters(routeMeters: number): number {
  return Math.max(1500, routeMeters * 0.01);
}

const edgeFrom = (leg: RoadLeg, source: EdgeSource): PlanningEdge => ({
  ...leg,
  source,
});

export function buildCorridorModel<T extends Station>(
  route: RoadRoute,
  candidates: readonly CorridorCandidate<T>[],
  /** Procedencia de los accesos; `estimate` en el modo de reserva (ADR 0027). */
  accessSource: EdgeSource = "provider",
): CorridorModel<T> {
  const L = route.leg.distanceMeters;
  const T0 = route.leg.durationSeconds;
  const cumulative = cumulativeLengthsKm(route.geometry);
  const polylineKm = cumulative[cumulative.length - 1] ?? 0;
  // La polilínea y la distancia del proveedor difieren un poco; se escala a esta última.
  const scale = polylineKm > 0 ? L / (polylineKm * 1000) : 0;
  const tolerance = inconsistencyToleranceMeters(L);
  const secondsAt = routeTimeProfile(route, cumulative);

  const unreachable: T[] = [];
  const located = candidates.flatMap((candidate) => {
    const { toStation, fromStation, station } = candidate;
    const location = locateOnPolyline(
      station.location,
      route.geometry,
      cumulative,
    );
    if (!toStation || !fromStation || !location) {
      unreachable.push(station);
      return [];
    }
    const x = Math.min(L, Math.max(0, location.alongKm * 1000 * scale));
    const tau = L > 0 ? secondsAt(x / L) : 0;
    const out = toStation.distanceMeters - x;
    const back = fromStation.distanceMeters - (L - x);
    return [
      {
        ...candidate,
        toStation,
        fromStation,
        x,
        consistent: out >= -tolerance && back >= -tolerance,
        out: Math.max(0, out),
        back: Math.max(0, back),
        outSeconds: Math.max(0, toStation.durationSeconds - tau),
        backSeconds: Math.max(0, fromStation.durationSeconds - (T0 - tau)),
        tau,
      },
    ];
  });
  located.sort((a, b) => a.x - b.x || (a.station.id < b.station.id ? -1 : 1));

  // Cotas inferiores con los datos reales del proveedor: un tramo estimado no
  // puede hacer que pasar por i acorte el viaje a j (o de i a destino), ni en
  // distancia ni en tiempo. Así se respeta la desigualdad triangular que exige
  // el optimizador aunque la velocidad no sea uniforme o la ida salga recortada.
  const between = located.map((a, i) =>
    located.map((b, j): PlanningEdge | null => {
      if (j <= i || !a.consistent || !b.consistent) return null;
      const straight =
        distanceInKm(a.station.location, b.station.location) * 1000;
      // Mismo emplazamiento: parar dos veces seguidas no tiene sentido.
      if (straight < 1) return null;
      return {
        distanceMeters: Math.max(
          straight,
          a.back + (b.x - a.x) + b.out,
          b.toStation.distanceMeters - a.toStation.distanceMeters,
          a.fromStation.distanceMeters - b.fromStation.distanceMeters,
        ),
        durationSeconds: Math.max(
          a.backSeconds + (b.tau - a.tau) + b.outSeconds,
          b.toStation.durationSeconds - a.toStation.durationSeconds,
          a.fromStation.durationSeconds - b.fromStation.durationSeconds,
        ),
        source: "estimate",
      };
    }),
  );

  return {
    graph: {
      nodes: located.map(({ station, price }) => ({ id: station.id, price })),
      direct: edgeFrom(route.leg, "provider"),
      fromOrigin: located.map(({ toStation }) =>
        edgeFrom(toStation, accessSource),
      ),
      toDestination: located.map(({ fromStation }) =>
        edgeFrom(fromStation, accessSource),
      ),
      between,
    },
    stations: located.map(({ station }) => station),
    detours: located.map(({ toStation, fromStation }) => ({
      distanceMeters: Math.max(
        0,
        toStation.distanceMeters + fromStation.distanceMeters - L,
      ),
      durationSeconds: Math.max(
        0,
        toStation.durationSeconds + fromStation.durationSeconds - T0,
      ),
    })),
    alongMeters: located.map(({ x }) => x),
    unreachable,
    inconsistent: located
      .filter(({ consistent }) => !consistent)
      .map(({ station }) => station.id),
  };
}

export interface CorridorPreselectionOptions {
  /** Anchura del pasillo a cada lado del trazado. */
  radiusKm: number;
  /** Anchura ampliada solo para tramos sin ninguna estación en el pasillo normal. */
  wideRadiusKm: number;
  maxCandidates: number;
}

export const CORRIDOR_PRESELECTION: CorridorPreselectionOptions = {
  radiusKm: 2,
  wideRadiusKm: 6,
  maxCandidates: 15,
};

/** Puntos del trazado por recuadro al descartar las gasolineras lejanas. */
const BLOCK_POINTS = 64;

/**
 * Descarte rápido: falso solo si el punto queda a más de `radiusKm` de todo el
 * trazado. Evita medir cada gasolinera de España contra miles de segmentos.
 */
export function nearRoute(
  geometry: readonly Coordinates[],
  radiusKm: number,
): (point: Coordinates) => boolean {
  // Un grado de latitud son unos 111 km; el 5 % cubre el redondeo.
  const latitudeMargin = (radiusKm / 111) * 1.05;
  const blocks: [number, number, number, number][] = [];
  for (let i = 0; i < geometry.length; i += BLOCK_POINTS) {
    // Con el primer punto del bloque siguiente, para no dejar huecos.
    const block = geometry.slice(i, i + BLOCK_POINTS + 1);
    const latitudes = block.map(({ latitude }) => latitude);
    const longitudes = block.map(({ longitude }) => longitude);
    const south = Math.min(...latitudes) - latitudeMargin;
    const north = Math.max(...latitudes) + latitudeMargin;
    const widest = Math.max(Math.abs(south), Math.abs(north));
    const longitudeMargin =
      latitudeMargin / Math.max(0.01, Math.cos((widest * Math.PI) / 180));
    blocks.push([
      south,
      north,
      Math.min(...longitudes) - longitudeMargin,
      Math.max(...longitudes) + longitudeMargin,
    ]);
  }
  return ({ latitude, longitude }) =>
    blocks.some(
      ([south, north, west, east]) =>
        latitude >= south &&
        latitude <= north &&
        longitude >= west &&
        longitude <= east,
    );
}

/** Gasolineras que se añaden si no hay ninguna al alcance de la salida. */
const FIRST_STOP_CANDIDATES = 3;

export interface CorridorWindow {
  fromKm: number;
  toKm: number;
  quota: number;
  selected: number;
  /** Se amplió el pasillo porque no había estaciones en el normal. */
  widened: boolean;
}

export type CorridorPreselection<T extends Station> =
  | { needed: false }
  | {
      needed: true;
      candidates: (Candidate<T> & { alongKm: number })[];
      windows: CorridorWindow[];
      /** Descartadas por estar cerradas al pasar por ellas. */
      closed: number;
    };

/**
 * Preselección adaptativa según autonomía, sin consultas al proveedor:
 * 1. Si el combustible inicial basta, no se pide ninguna matriz.
 * 2. El trazado se divide en tramos de media autonomía útil para repartir
 *    candidatas a lo largo de todo el viaje. No garantiza una cadena
 *    alcanzable (dos candidatas de tramos vecinos pueden distar casi una
 *    autonomía más los accesos): eso lo decide el optimizador.
 * 3. El cupo se reparte por igual entre tramos; en cada uno se alternan la más
 *    cercana al trazado y la más barata. Lo que un tramo no usa pasa a los demás.
 * 4. Un tramo sin estaciones en el pasillo normal se amplía una vez, en local.
 * 5. Si con el combustible de salida no se llega a ninguna, se incluyen hasta
 *    tres a las que sí; si la reserva lo impide, las más cercanas (ADR 0025).
 * Con `departAt` se descartan antes las cerradas a la llegada (ADR 0026).
 */
export function preselectAlongCorridor<T extends Station>(
  stations: readonly T[],
  fuel: FuelCode,
  route: RoadRoute,
  model: Pick<
    FuelModel,
    | "tankCapacity"
    | "reserve"
    | "arrivalReserve"
    | "initialFuel"
    | "consumptionPer100Km"
  >,
  options: CorridorPreselectionOptions = CORRIDOR_PRESELECTION,
  departAt: number | null = null,
): CorridorPreselection<T> {
  const routeKm = route.leg.distanceMeters / 1000;
  const start = model.initialFuel - model.reserve;
  const target = model.arrivalReserve - model.reserve;
  const directFuel = fuelForDistance(
    route.leg.distanceMeters,
    model.consumptionPer100Km,
  );
  if (start - directFuel >= target - 1e-9) return { needed: false };

  const cumulative = cumulativeLengthsKm(route.geometry);
  const polylineKm = cumulative[cumulative.length - 1] ?? 0;
  const scale = polylineKm > 0 ? routeKm / polylineKm : 0;
  const secondsAt = routeTimeProfile(route, cumulative);
  let closed = 0;
  const isNear = nearRoute(route.geometry, options.wideRadiusKm);
  const located = stations.flatMap((station) => {
    if (!isNear(station.location)) return [];
    const price = getStationPrice(station, fuel);
    // Sin precio válido no hay coste que optimizar: se excluye.
    if (price === null || price <= 0 || !isValidCoordinates(station.location))
      return [];
    const location = locateOnPolyline(
      station.location,
      route.geometry,
      cumulative,
    );
    if (!location || location.offsetKm > options.wideRadiusKm) return [];
    if (
      departAt !== null &&
      closedOnArrival(
        station,
        departAt,
        polylineKm > 0 ? secondsAt(location.alongKm / polylineKm) : 0,
      )
    ) {
      closed += 1;
      return [];
    }
    return [
      {
        station,
        price,
        screeningKm: location.offsetKm,
        alongKm: location.alongKm * scale,
      },
    ];
  });

  const usableKm =
    ((model.tankCapacity - model.reserve) / model.consumptionPer100Km) * 100;
  const windowKm = Math.max(25, usableKm / 2);
  const count = Math.max(1, Math.ceil(routeKm / windowKm));
  const total = options.maxCandidates;
  const windows: CorridorWindow[] = [];
  const pools: (typeof located)[] = [];
  for (let k = 0; k < count; k += 1) {
    const fromKm = k * windowKm;
    const toKm = k === count - 1 ? routeKm : (k + 1) * windowKm;
    const inWindow = located.filter(
      (c) =>
        c.alongKm >= fromKm &&
        (c.alongKm < toKm || (k === count - 1 && c.alongKm <= toKm)),
    );
    const narrow = inWindow.filter((c) => c.screeningKm <= options.radiusKm);
    const widened = narrow.length === 0 && inWindow.length > 0;
    pools.push(widened ? inWindow : narrow);
    windows.push({
      fromKm,
      toKm,
      // Reparto equitativo y determinista que suma exactamente `total`.
      quota:
        Math.floor(((k + 1) * total) / count) - Math.floor((k * total) / count),
      selected: 0,
      widened,
    });
  }

  const chosen = new Map<string, (typeof located)[number]>();
  pools.forEach((pool, k) => {
    for (const item of interleaveNearestAndCheapest(pool, windows[k].quota)) {
      chosen.set(item.station.id, item);
      windows[k].selected += 1;
    }
  });
  // Cupo sobrante: se completa con las mejores restantes de todo el corredor.
  const rest = pools.flat().filter((item) => !chosen.has(item.station.id));
  for (const item of interleaveNearestAndCheapest(rest, total - chosen.size)) {
    chosen.set(item.station.id, item);
    const k = windows.findIndex(
      (w, index) => item.alongKm < w.toKm || index === windows.length - 1,
    );
    windows[k].selected += 1;
  }
  // Saliendo con poco combustible, las elegidas del primer tramo pueden quedar
  // todas fuera de alcance: se cambian hasta tres por otras a las que se llega.
  const roadKm = (c: (typeof located)[number]) =>
    c.alongKm + c.screeningKm * 1.5;
  const rangeKm = (fuelAmount: number) =>
    (fuelAmount / model.consumptionPer100Km) * 100;
  const nearestKm = located.reduce((min, c) => Math.min(min, roadKm(c)), 1e9);
  const startKm =
    nearestKm <= rangeKm(start)
      ? rangeKm(start)
      : Math.min(
          rangeKm(model.initialFuel - Math.min(model.reserve, FIRST_LEG_FLOOR)),
          nearestKm + FIRST_LEG_MARGIN_KM,
        );
  const reachable = (c: (typeof located)[number]) => roadKm(c) <= startKm;
  if (![...chosen.values()].some(reachable)) {
    const near = located.filter(reachable);
    const narrow = near.filter((c) => c.screeningKm <= options.radiusKm);
    const windowOf = (c: (typeof located)[number]) =>
      windows.findIndex((w, k) => c.alongKm < w.toKm || k === count - 1);
    for (const item of interleaveNearestAndCheapest(
      narrow.length > 0 ? narrow : near,
      Math.min(FIRST_STOP_CANDIDATES, total),
    )) {
      if (chosen.size >= total) {
        const fullest = windows.reduce(
          (best, w, k) => (w.selected > windows[best].selected ? k : best),
          0,
        );
        const dropped = [...chosen.values()]
          .reverse()
          .find((c) => windowOf(c) === fullest && !reachable(c));
        if (!dropped) break;
        chosen.delete(dropped.station.id);
        windows[fullest].selected -= 1;
      }
      chosen.set(item.station.id, item);
      windows[windowOf(item)].selected += 1;
    }
  }
  const candidates = [...chosen.values()].sort(
    (a, b) => a.alongKm - b.alongKm || (a.station.id < b.station.id ? -1 : 1),
  );
  return { needed: true, candidates, windows, closed };
}
