import { fuelForDistance, type FuelModel } from "./optimizer";

/**
 * Salir con poco (ADR 0025). La reserva se respeta siempre que se pueda, pero
 * está para llegar a una gasolinera: si con ella no se alcanza ninguna, el
 * primer tramo puede gastarla. Después de la primera parada vuelve a ser
 * intocable.
 */

/** Lo que nunca se gasta (litros o kilos): el consumo real puede ser mayor. */
export const FIRST_LEG_FLOOR = 1;
/** Con la reserva en uso solo se mira un poco más allá de la más cercana. */
export const FIRST_LEG_MARGIN_KM = 10;

const EPSILON = 1e-9;

/**
 * Mínimo que debe quedar al llegar a la primera parada. Es la reserva, salvo
 * que la gasolinera más cercana obligue a gastar parte de ella.
 */
export function firstLegReserve(
  model: Pick<FuelModel, "reserve" | "initialFuel" | "consumptionPer100Km">,
  distancesMeters: readonly number[],
): number {
  const nearest = Math.min(...distancesMeters);
  if (!Number.isFinite(nearest)) return model.reserve;
  const left =
    model.initialFuel - fuelForDistance(nearest, model.consumptionPer100Km);
  const floor = Math.min(model.reserve, FIRST_LEG_FLOOR);
  if (left >= model.reserve - EPSILON || left < floor) return model.reserve;
  const margin = fuelForDistance(
    FIRST_LEG_MARGIN_KM * 1000,
    model.consumptionPer100Km,
  );
  return Math.max(floor, left - margin);
}
