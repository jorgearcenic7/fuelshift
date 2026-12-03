// Encuadres de los territorios españoles para la cámara de los mapas. Son solo
// vistas: el mapa se navega libremente, también fuera de España. La cobertura
// de precios y del servicio de rutas no cambia (ver `spainRegion` en
// `src/domain/refuel/routing-api.ts`, que valida cada consulta).

/** [[oeste, sur], [este, norte]] en grados. */
export type ViewBounds = [[number, number], [number, number]];

export type TerritoryId =
  | "peninsula"
  | "baleares"
  | "canarias"
  | "ceuta"
  | "melilla";

export interface Territory {
  id: TerritoryId;
  label: string;
  bounds: ViewBounds;
}

export const TERRITORIES: readonly Territory[] = [
  {
    id: "peninsula",
    label: "Península y Baleares",
    // Incluye Menorca (4,33° E); el encuadre inicial de los mapas.
    bounds: [
      [-9.6, 35.9],
      [4.5, 43.9],
    ],
  },
  {
    id: "baleares",
    label: "Baleares",
    bounds: [
      [1.1, 38.6],
      [4.4, 40.15],
    ],
  },
  {
    id: "canarias",
    label: "Canarias",
    bounds: [
      [-18.2, 27.6],
      [-13.3, 29.5],
    ],
  },
  {
    id: "ceuta",
    label: "Ceuta",
    bounds: [
      [-5.4, 35.86],
      [-5.26, 35.93],
    ],
  },
  {
    id: "melilla",
    label: "Melilla",
    bounds: [
      [-2.99, 35.26],
      [-2.91, 35.33],
    ],
  },
];

export function territoryBounds(id: TerritoryId): ViewBounds {
  return TERRITORIES.find((territory) => territory.id === id)!.bounds;
}

/** Encuadre con el que abren los mapas: España peninsular y Baleares. */
export const SPAIN_INITIAL_BOUNDS: ViewBounds = territoryBounds("peninsula");

/**
 * Límites de zoom comunes. Sin `maxBounds`: España es el encuadre inicial,
 * no un límite. Con el zoom mínimo 2 cabe medio mundo, de modo que alejarse
 * nunca «choca» contra un tope en una pantalla grande.
 */
export const MAP_ZOOM_LIMITS = { minZoom: 2, maxZoom: 18 } as const;
