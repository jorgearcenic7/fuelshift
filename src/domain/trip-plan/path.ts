import { firstLegSlack, MIN_PURCHASE, type FuelModel } from "./optimizer";

/**
 * Reparto de compras para una secuencia de paradas ya fijada (por ejemplo, tras
 * validar el itinerario con los legs reales). Es el algoritmo voraz clásico
 * para una ruta: en cada parada, si hay otra igual o más barata al alcance de un
 * depósito lleno, se compra lo justo para llegar a la primera de ellas; si no,
 * se llena, sin pasar de lo necesario para terminar con la reserva de llegada.
 * Es óptimo para una secuencia fija y no depende del lema del optimizador, así
 * que también sirve para contrastarlo.
 */
export type PathAllocation =
  | {
      feasible: true;
      purchases: number[];
      cost: number;
      /** Paradas que, con estos tramos, no necesitan comprar nada. */
      unnecessaryStops: number[];
    }
  | {
      feasible: false;
      reason:
        | "initial-fuel-below-reserve"
        | "first-stop-unreachable"
        | "gap-exceeds-range"
        | "arrival-reserve-unreachable";
      /** Tramo (0 = origen → primera parada) donde se incumple la reserva. */
      leg: number;
    };

const EPSILON = 1e-9;

/**
 * @param legFuel combustible de cada tramo: origen → p1, p1 → p2, …, pk → destino.
 * @param prices precio de cada parada, en el mismo orden.
 */
export function allocateOnPath(
  legFuel: readonly number[],
  prices: readonly number[],
  model: Pick<
    FuelModel,
    | "tankCapacity"
    | "reserve"
    | "firstLegReserve"
    | "arrivalReserve"
    | "initialFuel"
  >,
): PathAllocation {
  if (legFuel.length !== prices.length + 1) {
    throw new RangeError("Debe haber un tramo más que paradas.");
  }
  const usable = model.tankCapacity - model.reserve;
  const target = model.arrivalReserve - model.reserve;
  // Solo el tramo hasta una primera parada puede gastar parte de la reserva.
  const slack = prices.length > 0 ? firstLegSlack(model) : 0;
  let fuel = model.initialFuel - model.reserve;
  if (fuel < -slack - EPSILON) {
    return { feasible: false, reason: "initial-fuel-below-reserve", leg: 0 };
  }
  fuel -= legFuel[0];
  if (fuel < -slack - EPSILON) {
    return {
      feasible: false,
      reason:
        prices.length === 0 ? "gap-exceeds-range" : "first-stop-unreachable",
      leg: 0,
    };
  }
  if (prices.length === 0 && fuel < target - EPSILON) {
    return { feasible: false, reason: "arrival-reserve-unreachable", leg: 0 };
  }

  const k = prices.length;
  const purchases: number[] = [];
  let cost = 0;
  for (let i = 0; i < k; i += 1) {
    fuel = Math.max(i === 0 ? -slack : 0, fuel);
    let toCheaper: number | null = null;
    let distance = 0;
    for (let j = i + 1; j < k; j += 1) {
      distance += legFuel[j];
      if (distance > usable + EPSILON) break;
      if (prices[j] <= prices[i]) {
        toCheaper = distance;
        break;
      }
    }
    let remaining = target;
    for (let m = i + 1; m <= k; m += 1) remaining += legFuel[m];
    const goal = toCheaper ?? Math.min(usable, remaining);
    const purchase = Math.max(0, goal - fuel);
    purchases.push(purchase);
    cost += purchase * prices[i];
    fuel += purchase - legFuel[i + 1];
    if (fuel < -EPSILON) {
      const isLast = i === k - 1;
      return {
        feasible: false,
        reason:
          isLast && legFuel[i + 1] <= usable + EPSILON
            ? "arrival-reserve-unreachable"
            : "gap-exceeds-range",
        leg: i + 1,
      };
    }
  }
  if (fuel < target - EPSILON) {
    return { feasible: false, reason: "arrival-reserve-unreachable", leg: k };
  }
  return {
    feasible: true,
    purchases,
    cost,
    unnecessaryStops: purchases.flatMap((value, index) =>
      value <= MIN_PURCHASE ? [index] : [],
    ),
  };
}
