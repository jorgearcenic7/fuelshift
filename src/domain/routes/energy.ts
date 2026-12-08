import { quantityUnit, type RefuelFuel } from "@/domain/refuel/economics";
import { FUEL_LABELS } from "@/domain/stations";

/**
 * Vocabulario energético de la interfaz del planificador. Los componentes
 * visuales (nivel, paradas, gráfico) hablan de «energía» y piden aquí sus
 * palabras y unidades, de modo que el mismo diseño sirva más adelante para un
 * vehículo eléctrico con su propio optimizador.
 *
 * Electricidad conserva su propio algoritmo; aquí solo comparte vocabulario.
 */
export type EnergySource = "combustion" | "electric";

export interface EnergyVocabulary {
  source: EnergySource;
  /** Unidad de la cantidad: litros o kilos de combustible. */
  unit: "L" | "kg" | "kWh";
  /** Nombre del producto («Gasolina 95 E5»). */
  productName: string;
  /** «depósito» (combustión). */
  storageName: string;
  /** «repostaje» y su plural. */
  stopName: string;
  stopNamePlural: string;
  /** «gasolinera». */
  pointName: string;
  /** Verbo en infinitivo: «repostar». */
  stopVerb: string;
}

export function energyVocabulary(
  fuel: RefuelFuel | "electric",
): EnergyVocabulary {
  if (fuel === "electric")
    return {
      source: "electric",
      unit: "kWh",
      productName: "Electricidad",
      storageName: "batería",
      stopName: "recarga",
      stopNamePlural: "recargas",
      pointName: "cargador",
      stopVerb: "recargar",
    };
  return {
    source: "combustion",
    unit: quantityUnit(fuel),
    productName: FUEL_LABELS[fuel],
    storageName: "depósito",
    stopName: "repostaje",
    stopNamePlural: "repostajes",
    pointName: "gasolinera",
    stopVerb: "repostar",
  };
}

const quantity = new Intl.NumberFormat("es-ES", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

/** «12,3 L»; las décimas bastan para una cantidad orientativa. */
export function formatQuantity(value: number, unit: string): string {
  return `${quantity.format(Math.abs(value) < 0.05 ? 0 : value)} ${unit}`;
}
