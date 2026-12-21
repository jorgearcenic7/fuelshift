import { describe, expect, it } from "vitest";
import type { RoadRoute } from "@/domain/refuel/road-routing";
import type { ElectricSite, ElectricCandidate } from "./planning-types";
import { buildElectricGraph, selectElectricCandidates } from "./candidates";
import { connector, vehicle } from "./test-fixtures";

const conditions = { initialStateOfCharge: 0.8, includeAc: false };
const route: RoadRoute = {
  provider: "geoapify",
  computedAt: "2026-12-07T10:00:00Z",
  leg: { distanceMeters: 300000, durationSeconds: 10000 },
  geometry: [
    { latitude: 40, longitude: -4 },
    { latitude: 40, longitude: -1 },
  ],
};
const site = (id: string, longitude: number, latitude = 40): ElectricSite => ({
  id,
  location: { latitude, longitude },
  connectors: [connector({ siteId: id })],
});
const candidate = (id: string, alongKm: number): ElectricCandidate => ({
  site: site(id, -4 + alongKm / 100),
  alongKm,
  offsetKm: 0,
});
const leg = (km: number) => ({
  distanceMeters: km * 1000,
  durationSeconds: km * 40,
});

describe("preselección eléctrica con cobertura explícita", () => {
  it("reparte 15 plazas a escala realista y conserva los 12.178 identificadores", () => {
    const sites = Array.from({ length: 12178 }, (_, index) =>
      site(
        `S${String(index).padStart(5, "0")}`,
        -4 + ((index + 0.5) / 12178) * 3,
      ),
    );
    const selected = selectElectricCandidates(
      sites,
      route,
      vehicle(),
      conditions,
    );
    const reversed = selectElectricCandidates(
      sites.slice().reverse(),
      route,
      vehicle(),
      conditions,
    );
    expect(selected).toEqual(reversed);
    expect(selected.candidates).toHaveLength(15);
    expect(
      selected.coverage.windows.every((window) => window.selectedSites === 1),
    ).toBe(true);
    expect(
      selected.coverage.groups.flatMap((group) => group.memberIds),
    ).toHaveLength(12178);
    expect(selected.coverage.omitted).toHaveLength(12178 - 15);
    expect(
      new Set([
        ...selected.coverage.selectedSiteIds,
        ...selected.coverage.omitted.map((item) => item.siteId),
      ]).size,
    ).toBe(12178);
    expect(selected.coverage.limited).toBe(true);
  });

  it("desempata por identidad y no fusiona instalaciones coincidentes", () => {
    const a = site("A", -3);
    const b = site("B", -3);
    const result = selectElectricCandidates(
      [b, a],
      route,
      vehicle(),
      conditions,
      { maxCandidates: 1 },
    );
    expect(result.candidates.map((item) => item.site.id)).toEqual(["A"]);
    expect(result.candidates[0].site).toBe(a);
    expect(result.coverage.groups).toEqual([
      { id: expect.any(String), memberIds: ["A", "B"], selectedIds: ["A"] },
    ]);
    expect(result.coverage.omitted).toEqual([
      { siteId: "B", reason: "spatial-limit" },
    ]);
    const two = selectElectricCandidates([b, a], route, vehicle(), conditions, {
      maxCandidates: 2,
    });
    expect(two.candidates.map((item) => item.site.id)).toEqual(["A", "B"]);
  });

  it("comprueba corriente, estado y potencia en la misma opción", () => {
    const missing = site("missing", -3);
    missing.connectors = [connector({ siteId: "missing", maxPowerKw: null })];
    const inconsistent = site("inconsistent", -2);
    inconsistent.connectors = [
      connector({
        siteId: "inconsistent",
        powerInconsistent: true,
        powerConsistency: "inconsistent",
      }),
    ];
    const incompatible = site("incompatible", -2.5);
    incompatible.connectors = [
      connector({ siteId: "incompatible", standard: "OTHER" }),
    ];
    const ac = site("AC", -1.5);
    ac.connectors = [
      connector({
        siteId: "AC",
        standard: "IEC_62196_T2",
        powerType: "AC_3_PHASE",
        powerConsistency: "unverified",
        maxPowerKw: 22,
      }),
    ];
    const sites = [missing, inconsistent, incompatible, ac];
    const none = selectElectricCandidates(sites, route, vehicle(), conditions);
    expect(none.candidates).toEqual([]);
    expect(
      none.coverage.omitted.every((item) => item.reason === "incompatible"),
    ).toBe(true);
    expect(
      selectElectricCandidates(sites, route, vehicle(), {
        ...conditions,
        includeAc: true,
      }).candidates.map((item) => item.site.id),
    ).toEqual(["AC"]);
    expect(
      selectElectricCandidates(
        sites,
        route,
        vehicle({
          acOnly: true,
          dcMaxPowerKw: null,
          chargeSeconds10To80: null,
          chargeTimeSource: null,
        }),
        conditions,
      ).candidates.map((item) => item.site.id),
    ).toEqual(["AC"]);
  });

  it("amplía solo ventanas vacías y distingue fuera de corredor o geometría ausente", () => {
    const near = site("near", -3, 40.01);
    const farSameWindow = site("far-same", -3, 40.1);
    const farOtherWindow = site("far-other", -1.5, 40.1);
    const out = site("out", -1.1, 41);
    const selected = selectElectricCandidates(
      [near, farSameWindow, farOtherWindow, out],
      route,
      vehicle(),
      conditions,
      { maxCandidates: 2 },
    );
    expect(selected.candidates.map((item) => item.site.id)).toEqual([
      "near",
      "far-other",
    ]);
    expect(selected.coverage.windows.map((window) => window.widened)).toEqual([
      false,
      true,
    ]);
    expect(selected.coverage.omitted).toEqual([
      { siteId: "far-same", reason: "outside-corridor" },
      { siteId: "out", reason: "outside-corridor" },
    ]);
    expect(
      selectElectricCandidates(
        [near],
        { ...route, geometry: [] },
        vehicle(),
        conditions,
      ).coverage.omitted,
    ).toEqual([{ siteId: "near", reason: "no-route-geometry" }]);
    expect(
      selectElectricCandidates(
        [site("invalid", NaN)],
        route,
        vehicle(),
        conditions,
      ).coverage.omitted,
    ).toEqual([{ siteId: "invalid", reason: "invalid-coordinates" }]);
  });

  it("rechaza identidades contradictorias y opciones fuera del contrato", () => {
    expect(() =>
      selectElectricCandidates(
        [site("A", -3), site("A", -2)],
        route,
        vehicle(),
        conditions,
      ),
    ).toThrow("duplicada");
    const wrong = site("A", -3);
    wrong.connectors = [connector({ siteId: "B" })];
    expect(() =>
      selectElectricCandidates([wrong], route, vehicle(), conditions),
    ).toThrow("contradictoria");
    wrong.connectors = [connector({ siteId: "A" }), connector({ siteId: "A" })];
    expect(() =>
      selectElectricCandidates([wrong], route, vehicle(), conditions),
    ).toThrow("duplicada");
    for (const maxCandidates of [0, 16, 1.5, NaN])
      expect(() =>
        selectElectricCandidates([], route, vehicle(), conditions, {
          maxCandidates,
        }),
      ).toThrow();
    for (const radiusKm of [0, -1, Infinity])
      expect(() =>
        selectElectricCandidates([], route, vehicle(), conditions, {
          radiusKm,
        }),
      ).toThrow();
    expect(() =>
      selectElectricCandidates([], route, vehicle(), conditions, {
        radiusKm: 6,
        wideRadiusKm: 5,
      }),
    ).toThrow();
    expect(() =>
      selectElectricCandidates(
        [],
        { ...route, geometry: [{ latitude: 91, longitude: 0 }] },
        vehicle(),
        conditions,
      ),
    ).toThrow();
    expect(() =>
      selectElectricCandidates(
        [],
        { ...route, leg: leg(-1) },
        vehicle(),
        conditions,
      ),
    ).toThrow();
  });
});

describe("grafo eléctrico del corredor", () => {
  it("mantiene extremos medidos y estima solo enlaces de progreso", () => {
    const a = candidate("A", 50);
    const b = candidate("B", 200);
    const result = buildElectricGraph(route, [b, a], {
      toSite: [leg(205), leg(52)],
      fromSite: [leg(102), leg(253)],
    });
    expect(result.graph.nodes.map((item) => item.site.id)).toEqual(["A", "B"]);
    expect(result.graph.nodes[0]).toBe(a);
    expect(result.graph.fromOrigin).toEqual([
      { ...leg(52), source: "provider" },
      { ...leg(205), source: "provider" },
    ]);
    expect(result.graph.toDestination).toEqual([
      { ...leg(253), source: "provider" },
      { ...leg(102), source: "provider" },
    ]);
    expect(result.graph.between[0][1]?.source).toBe("estimate");
    expect(result.graph.between[0][1]?.distanceMeters).toBeGreaterThanOrEqual(
      158000,
    );
    expect(result.graph.between[1][0]).toBeNull();
    expect(result.graph.direct).toEqual({ ...route.leg, source: "provider" });
    expect(result.unreachable).toEqual([]);
    expect(result.inconsistent).toEqual([]);
  });

  it("no confirma accesos nulos, incoherentes ni instalaciones a menos de 100 m", () => {
    const a = candidate("A", 50);
    const b = candidate("B", 50.01);
    const c = candidate("C", 100);
    const bad = candidate("bad", 250);
    const isolated = candidate("island", 150);
    const result = buildElectricGraph(route, [a, b, c, bad, isolated], {
      toSite: [leg(50), leg(50.01), leg(100), leg(1), null],
      fromSite: [leg(250), leg(249.99), leg(200), leg(50), leg(150)],
    });
    expect(result.graph.between[0][1]).toBeNull();
    expect(result.graph.between[0][2]).not.toBeNull();
    expect(result.graph.between[2][3]).toBeNull();
    expect(result.graph.fromOrigin[3]).not.toBeNull();
    expect(result.unreachable).toEqual(["island"]);
    expect(result.inconsistent).toEqual(["bad"]);
    const sameProgress = buildElectricGraph(route, [a, { ...b, alongKm: 50 }], {
      toSite: [leg(50), leg(50)],
      fromSite: [leg(250), leg(250)],
    });
    expect(sameProgress.graph.between[0][1]).toBeNull();
  });

  it("rechaza dimensiones y valores corruptos antes del cálculo", () => {
    const a = candidate("A", 50);
    expect(() =>
      buildElectricGraph(route, [a], { toSite: [], fromSite: [] }),
    ).toThrow();
    expect(() =>
      buildElectricGraph(route, [a], {
        toSite: [leg(NaN)],
        fromSite: [leg(250)],
      }),
    ).toThrow();
    expect(() =>
      buildElectricGraph(route, [a, a], {
        toSite: [null, null],
        fromSite: [null, null],
      }),
    ).toThrow();
    expect(() =>
      buildElectricGraph(route, [{ ...a, alongKm: 301 }], {
        toSite: [null],
        fromSite: [null],
      }),
    ).toThrow();
    expect(() =>
      buildElectricGraph(route, [{ ...a, offsetKm: -1 }], {
        toSite: [null],
        fromSite: [null],
      }),
    ).toThrow();
    expect(() =>
      buildElectricGraph(route, [{ ...a, site: site("A", Infinity) }], {
        toSite: [null],
        fromSite: [null],
      }),
    ).toThrow();
  });
});

describe("perfil de tiempo del trazado en el grafo eléctrico (ADR 0016)", () => {
  it("usa el perfil del proveedor para repartir el tiempo entre recargas", () => {
    // 300 km: los primeros 150 km en 2 h (lento) y los otros 150 en 1 h.
    const geometry = Array.from({ length: 3 }, (_, i) => ({
      latitude: 40,
      longitude: -4 + i * 1.5,
    }));
    const base: RoadRoute = {
      ...route,
      leg: { distanceMeters: 300_000, durationSeconds: 3 * 3600 },
      geometry,
    };
    const profiled: RoadRoute = {
      ...base,
      timeline: [
        { index: 0, seconds: 0 },
        { index: 1, seconds: 2 * 3600 },
        { index: 2, seconds: 3 * 3600 },
      ],
    };
    const a = candidate("A", 100);
    const b = candidate("B", 200);
    const legs = {
      toSite: [
        { distanceMeters: 100_000, durationSeconds: 4800 },
        { distanceMeters: 200_000, durationSeconds: 8400 },
      ],
      fromSite: [
        { distanceMeters: 200_000, durationSeconds: 6000 },
        { distanceMeters: 100_000, durationSeconds: 2400 },
      ],
    };
    const between = (r: RoadRoute) =>
      buildElectricGraph(r, [a, b], legs).graph.between[0][1]!.durationSeconds;
    // Con perfil, A → B es 1 h, igual que dicen las matrices. Con velocidad
    // uniforme el reparto sobrestima la ida a B en 20 min.
    expect(between(profiled)).toBeCloseTo(3600, 0);
    expect(between(base)).toBeCloseTo(4800, 0);
    expect(
      buildElectricGraph(profiled, [a, b], legs).graph.fromOrigin[0]!
        .durationSeconds,
    ).toBe(4800);
  });
});
