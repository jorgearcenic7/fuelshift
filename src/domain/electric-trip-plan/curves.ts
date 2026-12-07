import { DEFAULT_TAPER_AT_FULL } from "./vehicle";
import { nonNegative, positive, stateOfCharge } from "./validation";

export const CHARGING_EFFICIENCY = 0.9;
export const CHARGING_STOP_SECONDS = 180;

function taper(value: number): number {
  if (positive(value, "tau") > 1) throw new RangeError("tau: debe ser ≤ 1");
  return value;
}

export function calibratedDcReferenceKw(
  capacityKwh: number,
  seconds10To80: number,
) {
  positive(capacityKwh, "capacityKwh");
  positive(seconds10To80, "seconds10To80");
  return positive(
    (capacityKwh * 0.7 * 3600) / (CHARGING_EFFICIENCY * seconds10To80),
    "referencePowerKw",
  );
}

/** Potencia de entrada, supuesto lineal de FuelShift; no curva de fabricante. */
export function dcPowerKw(
  referenceKw: number,
  soc: number,
  tau = DEFAULT_TAPER_AT_FULL,
): number {
  positive(referenceKw, "referenceKw");
  stateOfCharge(soc);
  taper(tau);
  // Esta forma conserva f(1)=tau incluso con tau muy pequeño.
  const factor =
    soc <= 0.8 ? 1 : Math.min(1, tau + ((1 - tau) * (1 - soc)) / 0.2);
  return positive(referenceKw * factor, "dcPowerKw");
}

export interface ChargeInterval {
  capacityKwh: number;
  fromSoc: number;
  toSoc: number;
  vehicleMaxKw: number;
  connectorKw: number;
}

function assertInterval(input: ChargeInterval): void {
  positive(input.capacityKwh, "capacityKwh");
  stateOfCharge(input.fromSoc);
  stateOfCharge(input.toSoc);
  if (input.toSoc < input.fromSoc)
    throw new RangeError("toSoc: inferior a fromSoc");
  positive(input.vehicleMaxKw, "vehicleMaxKw");
  positive(input.connectorKw, "connectorKw");
}

export function acChargeSeconds(input: ChargeInterval): number {
  assertInterval(input);
  const seconds = nonNegative(
    ((input.toSoc - input.fromSoc) * input.capacityKwh * 3600) /
      (CHARGING_EFFICIENCY * Math.min(input.vehicleMaxKw, input.connectorKw)),
    "chargeSeconds",
  );
  if (input.toSoc > input.fromSoc && seconds === 0)
    throw new RangeError("chargeSeconds: subdesbordamiento");
  return seconds;
}

/** Integral analítica por tramos: meseta, límite constante y rampa DC. */
export function dcChargeSeconds(
  input: ChargeInterval & { referenceKw: number; tau?: number },
): number {
  assertInterval(input);
  positive(input.referenceKw, "referenceKw");
  const tau = taper(
    input.tau === undefined ? DEFAULT_TAPER_AT_FULL : input.tau,
  );
  const cap = Math.min(input.vehicleMaxKw, input.connectorKw);
  const { fromSoc: from, toSoc: to, referenceKw: ref } = input;
  const plateau = Math.min(ref, cap);
  let integral = Math.max(0, Math.min(to, 0.8) - from) / plateau;
  const start = Math.max(from, 0.8);
  if (to > start) {
    if (tau === 1 || cap <= ref * tau) {
      integral += (to - start) / plateau;
    } else {
      const slope = (1 - tau) / 0.2;
      const cross = 0.8 + (1 - cap / ref) / slope;
      const rampStart = Math.max(start, Math.min(to, cross));
      integral += (rampStart - start) / cap;
      if (to > rampStart) {
        const first = dcPowerKw(1, rampStart, tau);
        const last = dcPowerKw(1, to, tau);
        const drop = (slope * (to - rampStart)) / first;
        // log1p evita cancelación cerca de tau=1; log separado evita overflow
        // de first/last cerca de tau=0.
        const logarithm =
          drop < 0.5 ? -Math.log1p(-drop) : Math.log(first) - Math.log(last);
        integral += logarithm / slope / ref;
      }
    }
  }
  const seconds = nonNegative(
    ((input.capacityKwh * 3600) / CHARGING_EFFICIENCY) * integral,
    "chargeSeconds",
  );
  if (to > from && seconds === 0)
    throw new RangeError("chargeSeconds: subdesbordamiento");
  return seconds;
}
