import {
  cumulativeLengthsKm,
  inconsistencyToleranceMeters,
  locateOnPolyline,
  routeTimeProfile,
} from "@/domain/trip-plan/corridor";
import type { PlanningEdge } from "@/domain/trip-plan/graph";
import type { CorridorLegs } from "@/domain/trip-plan/orchestration";
import {
  isValidCoordinates,
  type RoadLeg,
  type RoadRoute,
} from "@/domain/refuel/road-routing";
import { distanceInKm } from "@/domain/stations";
import type { ElectricTripConditions } from "@/domain/trip-plan/engines";
import { assessConnector } from "./connectors";
import type {
  ElectricCandidate,
  ElectricGraph,
  ElectricSite,
} from "./planning-types";
import { nonNegative, positive, text } from "./validation";
import { assertElectricConditions, type ElectricVehicle } from "./vehicle";

export interface ElectricCandidateOptions {
  maxCandidates?: number;
  radiusKm?: number;
  wideRadiusKm?: number;
}

export type CandidateOmission = {
  siteId: string;
  reason:
    | "incompatible"
    | "invalid-coordinates"
    | "no-route-geometry"
    | "outside-corridor"
    | "spatial-limit";
};

export interface ElectricCandidateCoverage {
  totalSites: number;
  compatibleSites: number;
  selectedSiteIds: string[];
  omitted: CandidateOmission[];
  /** Celdas de aproximadamente 100 m: solo reparten cupo, nunca son destinos. */
  groups: { id: string; memberIds: string[]; selectedIds: string[] }[];
  windows: {
    fromKm: number;
    toKm: number;
    compatibleSites: number;
    selectedSites: number;
    widened: boolean;
  }[];
  /** La preselección espacial no demuestra viabilidad ni optimalidad global. */
  limited: true;
}

function assertLeg(leg: RoadLeg): void {
  nonNegative(leg.distanceMeters, "distanceMeters");
  nonNegative(leg.durationSeconds, "durationSeconds");
}

function assertRoute(route: RoadRoute): void {
  assertLeg(route.leg);
  if (!route.geometry.every(isValidCoordinates))
    throw new RangeError("geometry: coordenadas inválidas");
}

const compareIds = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const proximityCell = (site: ElectricSite) =>
  `${Math.floor(site.location.latitude / 0.001)}:${Math.floor(site.location.longitude / 0.001)}`;

/** Cobertura longitudinal antes de repetir una zona; desempates sin orden de entrada. */
export function selectElectricCandidates(
  sites: readonly ElectricSite[],
  route: RoadRoute,
  vehicle: ElectricVehicle,
  conditions: ElectricTripConditions,
  options: ElectricCandidateOptions = {},
): { candidates: ElectricCandidate[]; coverage: ElectricCandidateCoverage } {
  assertElectricConditions(vehicle, conditions);
  assertRoute(route);
  const maximum = options.maxCandidates ?? 15;
  if (!Number.isInteger(maximum) || maximum < 1 || maximum > 15)
    throw new RangeError("maxCandidates: debe ser un entero entre 1 y 15");
  const radius = positive(options.radiusKm ?? 5, "radiusKm");
  const wideRadius = positive(options.wideRadiusKm ?? 25, "wideRadiusKm");
  if (wideRadius < radius)
    throw new RangeError("wideRadiusKm: inferior a radiusKm");
  const cumulative = cumulativeLengthsKm(route.geometry);
  const shapeKm = cumulative[cumulative.length - 1] ?? 0;
  const lengthKm = route.leg.distanceMeters / 1000;
  const scale = shapeKm > 0 ? lengthKm / shapeKm : 0;
  const windowSize = lengthKm > 0 ? lengthKm / maximum : 1;
  const windowOf = (candidate: ElectricCandidate) =>
    Math.min(maximum - 1, Math.floor(candidate.alongKm / windowSize));
  const omitted: CandidateOmission[] = [];
  const ids = new Set<string>();
  let compatibleSites = 0;
  const located: ElectricCandidate[] = [];
  for (const site of sites) {
    text(site.id, "site.id");
    if (ids.has(site.id)) throw new RangeError("site.id: identidad duplicada");
    ids.add(site.id);
    const connectorIds = new Set<string>();
    const assessments = site.connectors.map((connector) => {
      if (connector.siteId !== site.id)
        throw new RangeError("connector.siteId: identidad contradictoria");
      const key = JSON.stringify([connector.evseId, connector.connectorId]);
      if (connectorIds.has(key))
        throw new RangeError("connector: identidad duplicada");
      connectorIds.add(key);
      return assessConnector(vehicle, connector, conditions.includeAc);
    });
    if (!assessments.some((assessment) => assessment.usable)) {
      omitted.push({ siteId: site.id, reason: "incompatible" });
      continue;
    }
    compatibleSites++;
    if (!isValidCoordinates(site.location)) {
      omitted.push({ siteId: site.id, reason: "invalid-coordinates" });
      continue;
    }
    const projection = locateOnPolyline(
      site.location,
      route.geometry,
      cumulative,
    );
    if (!projection) {
      omitted.push({ siteId: site.id, reason: "no-route-geometry" });
      continue;
    }
    located.push({
      site,
      alongKm: Math.min(lengthKm, Math.max(0, projection.alongKm * scale)),
      offsetKm: projection.offsetKm,
    });
  }
  const windows = Array.from({ length: maximum }, (_, index) => {
    const members = located.filter(
      (candidate) => windowOf(candidate) === index,
    );
    const widened = !members.some((candidate) => candidate.offsetKm <= radius);
    return {
      fromKm: index * windowSize,
      toKm: Math.min(lengthKm, (index + 1) * windowSize),
      compatibleSites: members.length,
      selectedSites: 0,
      widened,
    };
  });
  const eligible = located.filter((candidate) => {
    const included =
      candidate.offsetKm <=
      (windows[windowOf(candidate)].widened ? wideRadius : radius);
    if (!included)
      omitted.push({ siteId: candidate.site.id, reason: "outside-corridor" });
    return included;
  });
  const order = (a: ElectricCandidate, b: ElectricCandidate) =>
    a.offsetKm - b.offsetKm || compareIds(a.site.id, b.site.id);
  const groups = new Map<string, ElectricCandidate[]>();
  for (const candidate of eligible) {
    const key = proximityCell(candidate.site);
    const members = groups.get(key) ?? [];
    members.push(candidate);
    groups.set(key, members);
  }
  for (const members of groups.values()) members.sort(order);
  // Primero un representante por celda; los demás miembros solo usan cupo sobrante.
  const representatives = [...groups.values()].map((members) => members[0]);
  const perWindow = windows.map((_, index) =>
    representatives
      .filter((candidate) => windowOf(candidate) === index)
      .sort(order),
  );
  const selected: ElectricCandidate[] = [];
  for (let round = 0; selected.length < maximum; round++) {
    let added = false;
    for (const members of perWindow) {
      if (members[round] && selected.length < maximum) {
        selected.push(members[round]);
        added = true;
      }
    }
    if (!added) break;
  }
  const selectedIds = new Set(selected.map((candidate) => candidate.site.id));
  for (const candidate of eligible.slice().sort(order)) {
    if (selected.length >= maximum) break;
    if (!selectedIds.has(candidate.site.id)) {
      selected.push(candidate);
      selectedIds.add(candidate.site.id);
    }
  }
  selected.sort(
    (a, b) => a.alongKm - b.alongKm || compareIds(a.site.id, b.site.id),
  );
  for (const candidate of eligible)
    if (!selectedIds.has(candidate.site.id))
      omitted.push({ siteId: candidate.site.id, reason: "spatial-limit" });
  for (const candidate of selected)
    windows[windowOf(candidate)].selectedSites++;
  return {
    candidates: selected,
    coverage: {
      totalSites: sites.length,
      compatibleSites,
      selectedSiteIds: selected.map((candidate) => candidate.site.id),
      omitted: omitted.sort((a, b) => compareIds(a.siteId, b.siteId)),
      groups: [...groups.entries()]
        .sort(([a], [b]) => compareIds(a, b))
        .map(([id, members]) => ({
          id,
          memberIds: members.map((candidate) => candidate.site.id),
          selectedIds: members
            .filter((candidate) => selectedIds.has(candidate.site.id))
            .map((candidate) => candidate.site.id),
        })),
      windows,
      limited: true,
    },
  };
}

/** Dos matrices del corredor; nunca una matriz completa ni accesos de otro miembro. */
export function buildElectricGraph(
  route: RoadRoute,
  candidates: readonly ElectricCandidate[],
  legs: CorridorLegs,
): { graph: ElectricGraph; unreachable: string[]; inconsistent: string[] } {
  assertRoute(route);
  if (
    candidates.length > 15 ||
    legs.toSite.length !== candidates.length ||
    legs.fromSite.length !== candidates.length
  )
    throw new RangeError("legs: dimensiones inválidas");
  const L = route.leg.distanceMeters;
  const T = route.leg.durationSeconds;
  const tolerance = inconsistencyToleranceMeters(L);
  const secondsAt = routeTimeProfile(route);
  const unreachable: string[] = [];
  const seen = new Set<string>();
  const located = candidates
    .flatMap((candidate, index) => {
      text(candidate.site.id, "site.id");
      if (seen.has(candidate.site.id))
        throw new RangeError("site.id: identidad duplicada");
      seen.add(candidate.site.id);
      if (!isValidCoordinates(candidate.site.location))
        throw new RangeError("site.location");
      nonNegative(candidate.offsetKm, "offsetKm");
      nonNegative(candidate.alongKm, "alongKm");
      if (candidate.alongKm * 1000 > L)
        throw new RangeError("alongKm: fuera del recorrido");
      const to = legs.toSite[index];
      const from = legs.fromSite[index];
      if (to) assertLeg(to);
      if (from) assertLeg(from);
      if (!to || !from) {
        unreachable.push(candidate.site.id);
        return [];
      }
      const x = candidate.alongKm * 1000;
      const seconds = L > 0 ? secondsAt(x / L) : 0;
      const out = to.distanceMeters - x;
      const back = from.distanceMeters - (L - x);
      return [
        {
          candidate,
          to,
          from,
          x,
          seconds,
          consistent: out >= -tolerance && back >= -tolerance,
          out: Math.max(0, out),
          back: Math.max(0, back),
          outSeconds: Math.max(0, to.durationSeconds - seconds),
          backSeconds: Math.max(0, from.durationSeconds - (T - seconds)),
        },
      ];
    })
    .sort(
      (a, b) =>
        a.x - b.x || compareIds(a.candidate.site.id, b.candidate.site.id),
    );
  const providerEdge = (leg: RoadLeg): PlanningEdge => ({
    ...leg,
    source: "provider",
  });
  return {
    graph: {
      nodes: located.map((entry) => entry.candidate),
      direct: providerEdge(route.leg),
      fromOrigin: located.map((entry) => providerEdge(entry.to)),
      toDestination: located.map((entry) => providerEdge(entry.from)),
      between: located.map((a, i) =>
        located.map((b, j): PlanningEdge | null => {
          if (j <= i || b.x <= a.x || !a.consistent || !b.consistent)
            return null;
          const straight =
            distanceInKm(a.candidate.site.location, b.candidate.site.location) *
            1000;
          if (straight < 100) return null;
          return {
            distanceMeters: Math.max(
              straight,
              a.back + b.x - a.x + b.out,
              b.to.distanceMeters - a.to.distanceMeters,
              a.from.distanceMeters - b.from.distanceMeters,
            ),
            durationSeconds: Math.max(
              a.backSeconds + b.seconds - a.seconds + b.outSeconds,
              b.to.durationSeconds - a.to.durationSeconds,
              a.from.durationSeconds - b.from.durationSeconds,
            ),
            source: "estimate",
          };
        }),
      ),
    },
    unreachable,
    inconsistent: located
      .filter((entry) => !entry.consistent)
      .map((entry) => entry.candidate.site.id),
  };
}
