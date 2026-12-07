/** Validación de magnitudes del dominio; nunca convierte unidades implícitamente. */
export function finite(value: number, field: string): number {
  if (!Number.isFinite(value))
    throw new RangeError(`${field}: valor no finito`);
  return value;
}

export function nonNegative(value: number, field: string): number {
  if (finite(value, field) < 0) throw new RangeError(`${field}: debe ser ≥ 0`);
  return value;
}

export function positive(value: number, field: string): number {
  if (finite(value, field) <= 0) throw new RangeError(`${field}: debe ser > 0`);
  return value;
}

export function stateOfCharge(value: number): number {
  if (nonNegative(value, "SOC") > 1) throw new RangeError("SOC: debe ser ≤ 1");
  return value;
}

export function text(value: string, field: string): void {
  if (typeof value !== "string" || !value.trim())
    throw new RangeError(`${field}: texto obligatorio`);
}
