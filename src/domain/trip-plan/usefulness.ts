import type { Station } from "@/domain/stations";
import type { PlanAlternative } from "./strategies";

/**
 * Paradas que se quedan por debajo del mínimo. El optimizador ya lo aplica
 * (`refuel-policy.ts`) y solo lo relaja si con él no hay ningún itinerario:
 * en ese caso esto las señala y busca la alternativa que menos tenga.
 */
/** Posiciones de las paradas que compran menos de `minPurchase`. */
export function smallStops(
  alternative: PlanAlternative,
  minPurchase: number | null,
): number[] {
  if (minPurchase === null || minPurchase <= 0) return [];
  return alternative.itinerary.stops
    .filter((stop) => stop.purchase < minPurchase - 1e-6)
    .map((stop) => stop.position);
}

export interface PracticalChoice<T extends Station> {
  /** Alternativa propuesta: la más barata sin paradas pequeñas. */
  alternative: PlanAlternative<T>;
  /** La más barata de la frontera, que se muestra siempre. */
  optimum: PlanAlternative<T>;
  /** Lo que cuesta de más la propuesta frente al óptimo (0 si coinciden). */
  premium: number;
  /** Paradas pequeñas que quedan si ninguna alternativa las evita. */
  smallStops: number[];
}

/**
 * Elige, dentro de la frontera ya calculada, la alternativa más barata sin
 * paradas por debajo de `minPurchase`; si no hay ninguna, la que menos tenga.
 * Con `minPurchase` null (preferencia desactivada) devuelve el óptimo.
 */
export function practicalAlternative<T extends Station>(
  front: readonly PlanAlternative<T>[],
  minPurchase: number | null,
): PracticalChoice<T> | null {
  if (front.length === 0) return null;
  const byOutlay = [...front].sort(
    (a, b) =>
      a.itinerary.comparableOutlay - b.itinerary.comparableOutlay ||
      a.itinerary.totalSeconds - b.itinerary.totalSeconds,
  );
  const optimum = byOutlay[0];
  const scored = byOutlay.map((alternative) => ({
    alternative,
    small: smallStops(alternative, minPurchase),
  }));
  const best = scored.reduce((winner, item) =>
    item.small.length < winner.small.length ? item : winner,
  );
  return {
    alternative: best.alternative,
    optimum,
    premium: best.alternative.itinerary.outlay - optimum.itinerary.outlay,
    smallStops: best.small,
  };
}
