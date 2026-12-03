import { quantityUnit, type RefuelFuel } from "@/domain/refuel/economics";
import { FUEL_LABELS } from "@/domain/stations";

/**
 * Vocabulario energético de la interfaz del planificador. Los componentes
 * visuales (nivel, paradas, gráfico) hablan de «energía» y piden aquí sus
 * palabras y unidades, de modo que el mismo diseño sirva más adelante para un
 * vehículo eléctrico con su propio optimizador.
 *
 * Hoy solo existe la combustión: el optimizador eléctrico (curva de carga no
 * lineal, potencia del punto, conectores) es otro algoritmo y no se mezcla con
 * el de repostaje. Añadirlo exigirá ampliar `EnergySource` y este módulo, no
 * reescribir los componentes.
 */
export type EnergySource = "combustion";

export interface EnergyVocabulary {
  source: EnergySource;
  /** Unidad de la cantidad: litros o kilos de combustible. */
  unit: "L" | "kg";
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

export function energyVocabulary(fuel: RefuelFuel): EnergyVocabulary {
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
