import type { ElectricSite } from "@/domain/electric-trip-plan/planning-types";

import { createChargingDetailStore, loadChargingIndex, type ChargingIndex } from "./charging";
import { DataContractError } from "./miteco";

export function requireRipreeIndex(index: ChargingIndex): asserts index is Extract<ChargingIndex, { retrievedAt: string }> {
  if (index.discovery) {
    throw new DataContractError("El planificador eléctrico no está disponible en modo DGT. Se conservan tus preferencias y tarifas.");
  }
}

export interface ElectricCatalog {
  sites: ElectricSite[];
  labels: Record<
    string,
    { name: string; municipality: string; address: string | null }
  >;
  generation: string;
  retrievedAt: string;
  source: string;
}

// El índice publica las coordenadas redondeadas a 5 decimales (≈1 m,
// INDEX_COORDINATE_DECIMALS del productor); el detalle provincial, las
// completas. Una misma instalación puede diferir hasta media unidad de la
// última cifra del índice. El margen añadido cubre el error de coma flotante
// (en el catálogo real, empates como 42,872245 → 42,87224 dan 5,0000000016e-6)
// y sigue muy por debajo de la precisión publicada. No se vuelve a redondear en
// el navegador: Math.round y el round de Python resuelven distinto los empates.
const INDEX_COORDINATE_DECIMALS = 5;
const INDEX_COORDINATE_TOLERANCE = 0.5 * 10 ** -INDEX_COORDINATE_DECIMALS + 1e-9;

function matchesIndexCoordinate(indexValue: number, detailValue: number) {
  return Math.abs(indexValue - detailValue) <= INDEX_COORDINATE_TOLERANCE;
}

/**
 * Solo se llama al calcular un viaje eléctrico. El índice agrupado no tiene
 * identidades de conectores: se cargan detalles antes de ofrecer candidatos.
 * Tres descargas simultáneas acotan el trabajo y cualquier fallo descarta el lote.
 */
export async function loadElectricCatalog(
  signal?: AbortSignal,
): Promise<ElectricCatalog> {
  signal?.throwIfAborted();
  const controller = new AbortController();
  const cancel = () => controller.abort(signal?.reason);
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    const index = await loadChargingIndex(controller.signal);
    requireRipreeIndex(index);
    const retrievedAt = index.retrievedAt;
    if (!Number.isFinite(Date.parse(retrievedAt))) {
      throw new DataContractError("Fecha del catálogo eléctrico inválida.");
    }
    const store = createChargingDetailStore();
    const provinces = [...index.provinces.values()];
    const batches: ElectricSite[][] = provinces.map(() => []);
    const labels: ElectricCatalog["labels"] = Object.create(null);
    const summaries = new Map(index.sites.map((site) => [site.id, site]));
    if (summaries.size !== index.sites.length) {
      throw new DataContractError(
        "Identidades repetidas en el índice eléctrico.",
      );
    }
    let next = 0;
    const worker = async () => {
      while (next < provinces.length) {
        controller.signal.throwIfAborted();
        const position = next++;
        const province = provinces[position];
        const details = await store.load(index, province.id, controller.signal);
        controller.signal.throwIfAborted();
        if (details.sites.size !== province.siteCount) {
          throw new DataContractError(
            "El recuento provincial eléctrico no coincide.",
          );
        }
        for (const site of details.sites.values()) {
          const summary = summaries.get(site.id);
          if (
            !summary ||
            summary.provinceId !== province.id ||
            !matchesIndexCoordinate(
              summary.location.latitude,
              site.location.latitude,
            ) ||
            !matchesIndexCoordinate(
              summary.location.longitude,
              site.location.longitude,
            ) ||
            !site.operator.code.trim()
          ) {
            throw new DataContractError(
              "El detalle eléctrico no corresponde al índice.",
            );
          }
          labels[site.id] = {
            name: site.name ?? site.operator.name,
            municipality: site.municipality,
            address: site.address,
          };
          batches[position].push({
            id: site.id,
            location: site.location,
            connectors: site.evses
              .filter((evse) => evse.accessible !== false)
              .flatMap((evse) =>
                evse.connectors.map((connector) => ({
                  siteId: site.id,
                  evseId: evse.id,
                  connectorId: connector.id,
                  operatorId: site.operator.code,
                  standard: connector.standard,
                  powerType: connector.powerType,
                  maxPowerKw: connector.maxPowerKw,
                  schemaVersion: index.schemaVersion,
                  powerInconsistent: connector.powerInconsistent,
                  powerConsistency: connector.powerConsistency,
                  provenance: {
                    source: "RIPREE (MITECO)",
                    generation: index.generation,
                    retrievedAt,
                  },
                })),
              ),
          });
        }
      }
    };
    const failure: { present: boolean; error?: unknown } = { present: false };
    const tasks = Array.from({ length: Math.min(3, provinces.length) }, () =>
      worker().catch((error: unknown) => {
        // Conservar la causa inicial: abortar las otras provincias no debe
        // convertir un error de integridad en una cancelación del usuario.
        if (!failure.present) {
          failure.present = true;
          failure.error = error;
        }
        controller.abort();
        throw error;
      }),
    );
    await Promise.allSettled(tasks);
    if (failure.present) throw failure.error;
    controller.signal.throwIfAborted();
    const sites = batches.flat();
    if (sites.length !== index.sites.length) {
      throw new DataContractError("El catálogo eléctrico está incompleto.");
    }
    return {
      sites,
      labels,
      generation: index.generation,
      retrievedAt,
      source: "RIPREE (MITECO)",
    };
  } finally {
    signal?.removeEventListener("abort", cancel);
  }
}
