import type { Page, Route } from "@playwright/test";

// Datos de recarga sintéticos y deterministas para las pruebas del mapa
// energético (contrato charging-* 1.1.0). Sustituyen a /data/recarga/ aunque
// out/ contenga el conjunto real, que se usa solo en la medición de
// rendimiento. Incluyen dos emplazamientos en el mismo punto, uno con
// conectores mixtos y otro en otra provincia con una potencia DC incoherente
// (declara más que su tensión × intensidad).

export const GENERATION = "e2e0000000000000000a";
export const NEWER_GENERATION = "e2e0000000000000000b";

/** Puerta del Sol: dos emplazamientos distintos en las mismas coordenadas. */
export const SHARED_POINT = { latitude: 40.41693, longitude: -3.70358 };

const STANDARDS = ["CHADEMO", "IEC_62196_T2", "IEC_62196_T2_COMBO"];
const POWER_TYPES = ["AC_3_PHASE", "DC"];

interface Fixture {
  id: string;
  province: string;
  latitude: number;
  longitude: number;
  name: string;
  operator: string;
  municipality: string;
  address: string;
  /**
   * [estándar, corriente, kW, conectores, incoherente] con índices de los
   * diccionarios; el último es 1 si la potencia supera tensión × intensidad.
   */
  groups: [number, number, number, number, 0 | 1][];
}

export const CHARGERS: Fixture[] = [
  {
    id: "E2E-SOL-A",
    province: "28",
    ...SHARED_POINT,
    name: "Recarga Sol Norte",
    operator: "VOLTIA ENERGÍA",
    municipality: "Madrid",
    address: "Puerta del Sol 1",
    // Mixto: Tipo 2 a 22 kW y CCS2 a 50 kW, en conectores distintos.
    groups: [
      [1, 0, 22, 2, 0],
      [2, 1, 50, 1, 0],
    ],
  },
  {
    id: "E2E-SOL-B",
    province: "28",
    ...SHARED_POINT,
    name: "Recarga Sol Sur",
    operator: "ELECTROVÍA",
    municipality: "Madrid",
    address: "Puerta del Sol 1",
    groups: [[2, 1, 150, 2, 0]],
  },
  {
    id: "E2E-RETIRO",
    province: "28",
    latitude: 40.41528,
    longitude: -3.68443,
    name: "Retiro Rápida",
    operator: "ELECTROVÍA",
    municipality: "Madrid",
    address: "Calle de Alcalá 100",
    groups: [
      [0, 1, 50, 1, 0],
      [2, 1, 50, 1, 0],
    ],
  },
  {
    id: "E2E-TOLEDO",
    province: "45",
    latitude: 39.8628,
    longitude: -4.0273,
    name: "Toledo Plaza",
    operator: "VOLTIA ENERGÍA",
    municipality: "Toledo",
    address: "Plaza de Zocodover 2",
    // Tipo 2 a 11 kW y un CCS2 que declara 400 kW con 400 V y 200 A (80 kW).
    groups: [
      [1, 0, 11, 2, 0],
      [2, 1, 400, 1, 1],
    ],
  },
];

const operators = [...new Set(CHARGERS.map((site) => site.operator))].sort();
const municipalities = [
  ...new Set(CHARGERS.map((site) => site.municipality)),
].sort();

export function indexBody(generation = GENERATION) {
  return {
    schema_version: "1.1.0",
    generation,
    retrieved_at: "2026-12-03T22:08:46Z",
    site_count: CHARGERS.length,
    operators,
    municipalities,
    standards: STANDARDS,
    power_types: POWER_TYPES,
    provinces: [
      { id: "28", name: "Madrid", file: "provinces/28.json", site_count: 3 },
      { id: "45", name: "Toledo", file: "provinces/45.json", site_count: 1 },
    ],
    sites: CHARGERS.map((site) => [
      site.id,
      site.province,
      site.latitude,
      site.longitude,
      site.name,
      operators.indexOf(site.operator),
      municipalities.indexOf(site.municipality),
      site.address,
      site.groups.reduce((sum, group) => sum + group[3], 0),
      site.groups,
    ]),
  };
}

export function provinceBody(province: string, generation = GENERATION) {
  return {
    schema_version: "1.1.0",
    generation,
    province: { id: province, name: province === "28" ? "Madrid" : "Toledo" },
    sites: CHARGERS.filter((site) => site.province === province).map(
      (site) => ({
        id: site.id,
        name: site.name,
        address: site.address,
        postal_code: province === "28" ? "28013" : "45001",
        municipality: site.municipality,
        location: { latitude: site.latitude, longitude: site.longitude },
        operator: { code: "ES*E2E", name: site.operator },
        parking_type: "VÍA PÚBLICA",
        facilities: [],
        opening_hours:
          site.id === "E2E-RETIRO"
            ? {
                kind: "regular",
                periods: [{ weekday: 1, begin: "08:00", end: "22:00" }],
              }
            : { kind: "24/7", periods: [] },
        evses: site.groups.flatMap((group, groupIndex) =>
          Array.from({ length: group[3] }, (_, position) => ({
            id: `ES*E2E*${site.id}*${groupIndex}${position}`,
            accessible: groupIndex === 0 ? true : null,
            capabilities: [],
            registry_code: null,
            registry_status: null,
            updated_at_local: "2026-11-20T10:30:00",
            connectors: [
              {
                id: "1",
                standard: STANDARDS[group[0]],
                format: "CABLE",
                power_type: POWER_TYPES[group[1]],
                max_power_kw: String(group[2]),
                max_voltage_v: group[1] === 1 ? 400 : null,
                max_amperage_a: group[4] === 1 ? "200" : null,
                power_inconsistent: group[4] === 1,
              },
            ],
          })),
        ),
      }),
    ),
  };
}

export interface ChargingLog {
  index: number;
  provinces: string[];
}

export type ChargingScenario =
  | "ok"
  | "index-missing"
  | "index-error"
  | "province-error"
  /** La provincia es de una publicación nueva; el índice se recarga. */
  | "newer-province";

const json = (route: Route, status: number, body: unknown) =>
  route
    .fulfill({
      status,
      contentType: "application/json",
      body: JSON.stringify(body),
    })
    .catch(() => undefined);

export async function mockCharging(
  page: Page,
  scenario: ChargingScenario = "ok",
): Promise<ChargingLog> {
  const log: ChargingLog = { index: 0, provinces: [] };
  let indexGeneration = GENERATION;
  await page.route("**/data/recarga/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/index.json")) {
      log.index += 1;
      if (scenario === "index-missing") return json(route, 404, {});
      if (scenario === "index-error") return json(route, 500, {});
      return json(route, 200, indexBody(indexGeneration));
    }
    const match = /provinces\/(\d{2})\.json$/.exec(url.pathname);
    if (match) {
      log.provinces.push(match[1]!);
      if (scenario === "province-error") return json(route, 500, {});
      if (scenario === "newer-province") {
        // A partir de aquí el índice también es de la generación nueva.
        indexGeneration = NEWER_GENERATION;
        return json(route, 200, provinceBody(match[1]!, NEWER_GENERATION));
      }
      return json(route, 200, provinceBody(match[1]!));
    }
    return route.fulfill({ status: 404, body: "" });
  });
  return log;
}
