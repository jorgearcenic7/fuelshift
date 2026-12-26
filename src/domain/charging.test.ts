import { describe, expect, it } from "vitest";

import {
  activeChargingFilterCount,
  chargingKey,
  chargingOperators,
  chargingStandards,
  DEFAULT_CHARGING_FILTERS,
  describeGroups,
  describeOpeningHours,
  describeReveRestrictions,
  formatRevePriceComponent,
  reveTariffTiming,
  simpleReveEnergyPrice,
  matchChargingSites,
  sortChargingResults,
  chargerTooltip,
  isChargingKey,
  latestUpdate,
  legacyPowerConsistency,
  matchesConnectorFilters,
  powerClass,
  siteIdFromKey,
  sitePower,
  standardLabel,
  type ChargingReveTariff,
  type ChargingSiteDetail,
  type ChargingSiteSummary,
  type ConnectorGroup,
} from "./charging";

/** Como los muestra la lista: filtrados y ordenados. */
const filterChargingSites = (
  ...[sites, filters, userLocation]: Parameters<typeof matchChargingSites>
) =>
  sortChargingResults(
    matchChargingSites(sites, filters, userLocation),
    userLocation,
  );

function site(
  id: string,
  groups: ConnectorGroup[],
  extra: Partial<ChargingSiteSummary> = {},
): ChargingSiteSummary {
  return {
    id,
    key: chargingKey(id),
    provinceId: "28",
    location: { latitude: 40.4, longitude: -3.7 },
    name: `Sitio ${id}`,
    operator: "OPERADOR A",
    municipality: "Madrid",
    address: "Calle Mayor 1",
    evseCount: 1,
    connectorCount: groups.reduce((sum, group) => sum + (group.count ?? 0), 0),
    groups,
    ...sitePower(groups),
    searchText: `sitio ${id} operador a calle mayor 1 madrid`,
    ...extra,
  };
}

const ccs150: ConnectorGroup = {
  standard: "IEC_62196_T2_COMBO",
  powerType: "DC",
  powerKw: 150,
  count: 2,
  inconsistent: false,
  consistency: "consistent",
};
const type2ac22: ConnectorGroup = {
  standard: "IEC_62196_T2",
  powerType: "AC_3_PHASE",
  powerKw: 22,
  count: 1,
  inconsistent: false,
  consistency: "unverified",
};
// Caso real de RIPREE: declara 1000 kW con 1000 V y 200 A.
const ccs1000Inconsistent: ConnectorGroup = {
  standard: "IEC_62196_T2_COMBO",
  powerType: "DC",
  powerKw: 1000,
  count: 1,
  inconsistent: true,
  consistency: "inconsistent",
};

describe("tarifas REVE", () => {
  const component = {
    type: "ENERGY" as const,
    priceExcludingVat: "0.49",
    vatPercent: "21",
    stepSize: 1,
  };
  const now = Date.parse("2026-12-22T12:00:00Z");
  const tariff: ChargingReveTariff = {
    id: "x",
    currency: "EUR",
    type: null,
    updatedAt: "2026-12-22T10:00:00Z",
    startAt: null,
    endAt: null,
    minPrice: null,
    maxPrice: null,
    elements: [{ restrictions: null, priceComponents: [component] }],
  };

  function detailWithTariff(
    value: ChargingReveTariff,
    connectorId: string | null = "1",
  ): ChargingSiteDetail {
    return {
      id: "location",
      name: null,
      address: null,
      postalCode: null,
      municipality: "Madrid",
      location: { latitude: 40.4, longitude: -3.7 },
      operator: { code: "A", name: "OPERADOR A" },
      parkingType: null,
      facilities: [],
      openingHours: { kind: "unknown", periods: [] },
      evses: [
        {
          id: "ES*FSX*E0001",
          accessible: null,
          capabilities: [],
          updatedAtLocal: "2026-12-22T10:00:00",
          connectors: [
            {
              id: "1",
              standard: "IEC_62196_T2_COMBO",
              format: "CABLE",
              powerType: "DC",
              maxPowerKw: 150,
              maxVoltageV: null,
              maxAmperageA: null,
              powerInconsistent: false,
              powerConsistency: "unverified",
            },
          ],
          reve: {
            tariffStatus: "reported",
            tariffs: [
              {
                ripreeConnectorId: connectorId,
                connector: null,
                tariffs: [value],
              },
            ],
          },
        },
      ],
    };
  }

  it("muestra la dimensión, la moneda y el IVA sin asumir un importe final", () => {
    expect(formatRevePriceComponent(component, "EUR")).toContain("0,49 €/kWh");
    expect(formatRevePriceComponent(component, "EUR")).toContain("IVA 21 %");
    expect(
      formatRevePriceComponent({ ...component, vatPercent: null }, "EUR"),
    ).toContain("IVA no aplicado");
    expect(
      formatRevePriceComponent({ ...component, vatPercent: "0" }, "USD"),
    ).toContain("0,49 USD/kWh · IVA 0 %");
    expect(
      formatRevePriceComponent({ ...component, type: "FLAT" }, "EUR"),
    ).toContain("por sesión");
  });

  it("reevalúa el inicio y caducidad de la tarifa en el navegador", () => {
    expect(reveTariffTiming(tariff, now)).toBe("current");
    expect(
      reveTariffTiming({ ...tariff, startAt: "2026-12-23T00:00:00Z" }, now),
    ).toBe("future");
    expect(
      reveTariffTiming({ ...tariff, endAt: "2026-12-21T00:00:00Z" }, now),
    ).toBe("expired");
  });

  it("expone las restricciones que afectan al precio", () => {
    expect(
      describeReveRestrictions({ day_of_week: ["MONDAY"], min_duration: 2700 }),
    ).toContain("lunes");
    expect(describeReveRestrictions({ min_duration: 2700 })).toContain("2700");
  });

  it("destaca solo una tarifa energética vinculada al único conector", () => {
    expect(simpleReveEnergyPrice(detailWithTariff(tariff), now)).toEqual({
      component,
      updatedAt: tariff.updatedAt,
    });
    expect(
      simpleReveEnergyPrice(detailWithTariff(tariff, null), now),
    ).toBeNull();
    expect(
      simpleReveEnergyPrice(detailWithTariff(tariff, "2"), now),
    ).toBeNull();
  });

  it("no presenta un precio simple cuando existen recargos o restricciones", () => {
    const withFlat = detailWithTariff({
      ...tariff,
      elements: [
        {
          restrictions: null,
          priceComponents: [component, { ...component, type: "FLAT" }],
        },
      ],
    });
    const withRestrictions = detailWithTariff({
      ...tariff,
      elements: [
        {
          restrictions: { day_of_week: ["MONDAY"] },
          priceComponents: [component],
        },
      ],
    });
    expect(simpleReveEnergyPrice(withFlat, now)).toBeNull();
    expect(simpleReveEnergyPrice(withRestrictions, now)).toBeNull();
  });

  it("no destaca tarifas futuras, caducadas, de perfil o con otro precio", () => {
    const variants: ChargingReveTariff[] = [
      { ...tariff, startAt: "2026-12-23T00:00:00Z" },
      { ...tariff, endAt: "2026-12-21T00:00:00Z" },
      { ...tariff, type: "PROFILE_CHEAP" },
      { ...tariff, currency: "USD" },
      { ...tariff, minPrice: { exclVat: "1", inclVat: null } },
      { ...tariff, maxPrice: { exclVat: "10", inclVat: null } },
      { ...tariff, elements: [] },
      {
        ...tariff,
        elements: [
          {
            restrictions: null,
            priceComponents: [{ ...component, type: "TIME" }],
          },
        ],
      },
    ];
    for (const variant of variants) {
      expect(simpleReveEnergyPrice(detailWithTariff(variant), now)).toBeNull();
    }
  });
});

describe("filtros de conector", () => {
  const mixed = site("mixto", [ccs150, type2ac22]);

  it("exige estándar, corriente y potencia en el mismo conector", () => {
    const filters = { ...DEFAULT_CHARGING_FILTERS };
    // Tipo 2 existe y 50 kW existe, pero no en el mismo conector.
    expect(
      matchesConnectorFilters(mixed, {
        ...filters,
        standard: "IEC_62196_T2",
        minPowerKw: 50,
      }),
    ).toBe(false);
    expect(
      matchesConnectorFilters(mixed, {
        ...filters,
        standard: "IEC_62196_T2_COMBO",
        minPowerKw: 50,
      }),
    ).toBe(true);
    // AC con 150 kW: ningún conector lo cumple.
    expect(
      matchesConnectorFilters(mixed, {
        ...filters,
        current: "AC",
        minPowerKw: 150,
      }),
    ).toBe(false);
    expect(matchesConnectorFilters(mixed, { ...filters, current: "DC" })).toBe(
      true,
    );
  });

  it("sin filtros de conector, todo emplazamiento cumple", () => {
    expect(matchesConnectorFilters(mixed, DEFAULT_CHARGING_FILTERS)).toBe(true);
  });

  it("cuenta solo los filtros propios de la recarga", () => {
    expect(activeChargingFilterCount(DEFAULT_CHARGING_FILTERS)).toBe(0);
    expect(
      activeChargingFilterCount({
        ...DEFAULT_CHARGING_FILTERS,
        search: "madrid",
        current: "DC",
        minPowerKw: 50,
      }),
    ).toBe(2);
  });
});

describe("búsqueda y orden", () => {
  const sites = [
    site("lento", [type2ac22], {
      operator: "OPERADOR B",
      searchText: "lento operador b avenida sol toledo",
      location: { latitude: 39.86, longitude: -4.02 },
    }),
    site("rapido", [ccs150]),
  ];

  it("busca sin tildes en nombre, operador, dirección y municipio", () => {
    const found = filterChargingSites(
      sites,
      { ...DEFAULT_CHARGING_FILTERS, search: "Tolédo" },
      null,
    );
    expect(found.map((item) => item.id)).toEqual(["lento"]);
  });

  it("filtra por operador", () => {
    expect(
      filterChargingSites(
        sites,
        { ...DEFAULT_CHARGING_FILTERS, operator: "OPERADOR B" },
        null,
      ).map((item) => item.id),
    ).toEqual(["lento"]);
  });

  it("ordena por potencia sin ubicación y por distancia con ella", () => {
    expect(
      filterChargingSites(sites, DEFAULT_CHARGING_FILTERS, null).map(
        (item) => item.id,
      ),
    ).toEqual(["rapido", "lento"]);
    const nearToledo = filterChargingSites(sites, DEFAULT_CHARGING_FILTERS, {
      latitude: 39.86,
      longitude: -4.02,
    });
    expect(nearToledo.map((item) => item.id)).toEqual(["lento", "rapido"]);
    expect(nearToledo[0]!.distanceKm).toBeCloseTo(0, 3);
  });

  it("agrupa operadores y estándares por frecuencia", () => {
    expect(chargingOperators(sites)[0]).toEqual({
      name: "OPERADOR A",
      count: 1,
    });
    expect(chargingStandards(sites).map((item) => item.code)).toEqual([
      "IEC_62196_T2_COMBO",
      "IEC_62196_T2",
    ]);
  });
});

describe("textos", () => {
  it("nombra los estándares habituales", () => {
    expect(standardLabel("IEC_62196_T2_COMBO")).toBe("CCS2");
    expect(standardLabel("DOMESTIC_F")).toBe("Schuko");
    expect(standardLabel("NUEVO_ESTANDAR")).toBe("NUEVO ESTANDAR");
  });

  it("clasifica la potencia para el color del marcador", () => {
    expect([7.4, 49.9, 50, 149, 150, 350].map(powerClass)).toEqual([
      0, 0, 1, 1, 2, 2,
    ]);
  });

  it("resume los conectores de mayor a menor potencia", () => {
    expect(describeGroups([type2ac22, ccs150])).toBe(
      "2 × CCS2 150 kW · 1 × Tipo 2 22 kW",
    );
  });

  it("describe horarios sin inventar los no informados", () => {
    expect(describeOpeningHours({ kind: "24/7", periods: [] })).toEqual([
      "Abierto 24 horas, todos los días",
    ]);
    expect(describeOpeningHours({ kind: "unknown", periods: [] })).toEqual([
      "Horario no informado",
    ]);
    expect(
      describeOpeningHours({
        kind: "regular",
        periods: [
          { weekday: 2, begin: "08:00", end: "20:00" },
          { weekday: 1, begin: "07:00", end: "23:59" },
          { weekday: 1, begin: "00:00", end: "01:00" },
        ],
      }),
    ).toEqual(["Lunes: 07:00–23:59, 00:00–01:00", "Martes: 08:00–20:00"]);
  });

  it("toma la actualización más reciente de los EVSE", () => {
    const detail = {
      evses: [
        { updatedAtLocal: "2026-02-25T12:08:46" },
        { updatedAtLocal: "2026-03-01T09:00:00" },
      ],
    } as unknown as ChargingSiteDetail;
    expect(latestUpdate(detail)).toBe("2026-03-01T09:00:00");
  });

  it("distingue claves de recarga de las de gasolineras", () => {
    expect(isChargingKey(chargingKey("ABC"))).toBe(true);
    expect(isChargingKey("12345")).toBe(false);
    expect(isChargingKey(null)).toBe(false);
    expect(siteIdFromKey(chargingKey("ABC"))).toBe("ABC");
  });
});

describe("potencias declaradas incoherentes", () => {
  const mixed = site("M", [ccs1000Inconsistent, { ...ccs150, powerKw: 100 }]);
  const onlyInconsistent = site("I", [ccs1000Inconsistent, type2ac22]);
  const coherent = site("C", [ccs150]);

  it("conserva la potencia oficial y separa la coherente", () => {
    expect(sitePower(mixed.groups)).toEqual({
      maxPowerKw: 1000,
      coherentMaxPowerKw: 100,
      powerInconsistent: true,
    });
    // Si un conector coherente declara lo mismo, la máxima no es dudosa.
    expect(
      sitePower([ccs1000Inconsistent, { ...ccs150, powerKw: 1000 }])
        .powerInconsistent,
    ).toBe(false);
    expect(sitePower(coherent.groups).powerInconsistent).toBe(false);
  });

  it("una potencia incoherente no cumple la potencia mínima", () => {
    const at150 = { ...DEFAULT_CHARGING_FILTERS, minPowerKw: 150 };
    expect(matchesConnectorFilters(mixed, at150)).toBe(false);
    expect(matchesConnectorFilters(coherent, at150)).toBe(true);
    // Con 50 kW cumple por su conector coherente de 100 kW.
    expect(matchesConnectorFilters(mixed, { ...at150, minPowerKw: 50 })).toBe(
      true,
    );
    // El conector existe: estándar y corriente sí cuentan.
    expect(
      matchesConnectorFilters(onlyInconsistent, {
        ...DEFAULT_CHARGING_FILTERS,
        standard: "IEC_62196_T2_COMBO",
        current: "DC",
      }),
    ).toBe(true);
  });

  it("ordena por la potencia coherente, no por la cifra dudosa", () => {
    const sorted = filterChargingSites(
      [mixed, onlyInconsistent, coherent],
      DEFAULT_CHARGING_FILTERS,
      null,
    ).map((result) => result.id);
    expect(sorted).toEqual(["C", "M", "I"]);
  });

  it("lo dice en el resumen de conectores y en el tooltip", () => {
    expect(describeGroups(mixed.groups)).toBe(
      "1 × CCS2 1000 kW (incoherente) · 2 × CCS2 100 kW",
    );
    expect(chargerTooltip(mixed)).toBe(
      "Sitio M · 1000 kW declarados, incoherentes con su tensión e intensidad",
    );
    expect(chargerTooltip(coherent)).toBe("Sitio C · hasta 150 kW");
  });
});

describe("estado de coherencia de potencia (ADR 0011, D3)", () => {
  it("adapta el booleano 1.1.0 sin suponer nunca coherencia", () => {
    expect(legacyPowerConsistency(true)).toBe("inconsistent");
    expect(legacyPowerConsistency(false)).toBe("unverified");
  });

  it("el mapa conserva su semántica: «sin verificar» cuenta como no marcado", () => {
    // Mismo resultado que con 1.1.0, donde ese grupo era inconsistent: false.
    const unverifiedDc = { ...ccs150, consistency: "unverified" as const };
    expect(sitePower([unverifiedDc, ccs1000Inconsistent])).toEqual({
      maxPowerKw: 1000,
      coherentMaxPowerKw: 150,
      powerInconsistent: true,
    });
    expect(sitePower([unverifiedDc])).toEqual(sitePower([ccs150]));
  });
});
