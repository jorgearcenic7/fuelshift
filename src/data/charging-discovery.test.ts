import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";

import { DEFAULT_CHARGING_FILTERS, matchesConnectorFilters } from "@/domain/charging";

import { createChargingDetailStore, loadChargingIndex, parseChargingDiscovery } from "./charging";
import { requireRipreeIndex } from "./electric-catalog";

const site = {
  id: "2026000001", province_id: "28", latitude: 40.41, longitude: -3.70,
  name: "Ensayo DGT", operator: null, municipality: "Madrid", address: null,
  groups: [
    { standard: "IEC_62196_T2", power_type: "AC_3_PHASE", max_power_kw: 22 },
    { standard: "IEC_62196_T2_COMBO", power_type: "DC", max_power_kw: 150 },
  ],
};
const dgt = { schema_version: "1.0.0", source: "dgt-datex-ii", generation: "dcdcdcdcdcdcdcdcdcdc", reported_at: "2026-12-15T09:00:00Z", provinces: {28: "Madrid"}, sites: [site] };
const ripree = JSON.parse(readFileSync(new URL("../../contracts/examples/recarga-1.2/index.json", import.meta.url), "utf8"));

it("pone DGT tras una habilitación explícita del mismo lector y admite el regreso de RIPREE", async () => {
  const fetcher = vi.fn(async () => Response.json(dgt));
  const signal = new AbortController().signal;
  await expect(loadChargingIndex(signal, {fetcher, enableDiscovery: false})).rejects.toThrow();
  const fallback = await loadChargingIndex(signal, {fetcher, enableDiscovery: true});
  expect(fallback.discovery?.reportedAt).toBe(dgt.reported_at);
  expect(fallback.retrievedAt).toBeNull();
  expect(fallback.sites[0]).toMatchObject({key: "c:2026000001", evseCount: null, connectorCount: null});
  expect(() => requireRipreeIndex(fallback)).toThrow(/no está disponible en modo DGT/);
  await expect(createChargingDetailStore({fetcher}).load(fallback, "28")).rejects.toThrow(/no tiene detalle RIPREE/);
  expect(fetcher).toHaveBeenCalledTimes(2);
  fetcher.mockImplementation(async () => Response.json(ripree));
  const recovered = await loadChargingIndex(signal, {fetcher, enableDiscovery: true, reload: true});
  expect(recovered.discovery).toBeUndefined();
  expect(recovered.sites[0].key).toBe(fallback.sites[0].key);
  expect(() => requireRipreeIndex(recovered)).not.toThrow();
});

it("no permite duplicar un ID y aplica tipo y potencia a la misma firma", () => {
  expect(() => parseChargingDiscovery({...dgt, sites: [site, site]})).toThrow(/duplicado/);
  const index = parseChargingDiscovery(dgt);
  const entry = index.sites[0];
  expect(matchesConnectorFilters(entry, {...DEFAULT_CHARGING_FILTERS, standard: "IEC_62196_T2", minPowerKw: 50})).toBe(false);
  expect(matchesConnectorFilters(entry, {...DEFAULT_CHARGING_FILTERS, standard: "IEC_62196_T2_COMBO", minPowerKw: 50})).toBe(true);
  expect(entry.groups.every(({ count }) => count === null)).toBe(true);
});
