import { INPUT_LIMITS, type EnergyField } from "./energy-comparison";
import type { VehicleProfile } from "./routes/vehicle-profiles";

export const COMPARISON_STORAGE_KEY = "fuelshift:comparador:v1";
export const CHARGING_MODES = ["single", "home", "public", "mixed"] as const;
export type ChargingMode = (typeof CHARGING_MODES)[number];
export type ScenarioField = "homePrice" | "publicPrice" | "homeShare";
type ConsumptionField =
  | "gasolineConsumption"
  | "dieselConsumption"
  | "electricConsumption";

export const SCENARIO_LIMITS = {
  homePrice: INPUT_LIMITS.electricPrice,
  publicPrice: INPUT_LIMITS.electricPrice,
  homeShare: { min: 0, max: 100 },
} as const;

export interface ComparisonPreferences {
  version: 1;
  advanced: boolean;
  mode: ChargingMode;
  edits: Partial<Record<EnergyField | ScenarioField, string>>;
}

export const DEFAULT_COMPARISON: ComparisonPreferences = {
  version: 1,
  advanced: false,
  mode: "single",
  edits: {},
};

export function comparisonNumber(value: string): number {
  return /^(?:\d{1,6}(?:[.,]\d{1,8})?|[.,]\d{1,8})$/.test(value)
    ? Number(value.replace(",", "."))
    : Number.NaN;
}

export function acceptsComparisonValue(
  field: EnergyField | ScenarioField,
  value: string,
) {
  const limits =
    field in SCENARIO_LIMITS
      ? SCENARIO_LIMITS[field as ScenarioField]
      : INPUT_LIMITS[field as EnergyField];
  const number = comparisonNumber(value);
  return (
    number >= limits.min &&
    number <= limits.max &&
    (!("integer" in limits) || !limits.integer || Number.isInteger(number))
  );
}

export function parseComparisonPreferences(
  raw: string | null,
): ComparisonPreferences | null {
  if (!raw || raw.length > 2048) return DEFAULT_COMPARISON;
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object" || !("version" in value))
      return DEFAULT_COMPARISON;
    if (value.version !== 1) return null;
    const edits: ComparisonPreferences["edits"] = {};
    if ("edits" in value && value.edits && typeof value.edits === "object") {
      const fields = [
        ...Object.keys(INPUT_LIMITS),
        ...Object.keys(SCENARIO_LIMITS),
      ] as (EnergyField | ScenarioField)[];
      for (const field of fields) {
        const input = (value.edits as Record<string, unknown>)[field];
        if (typeof input === "string" && acceptsComparisonValue(field, input))
          edits[field] = input;
      }
    }
    const mode =
      "mode" in value
        ? (CHARGING_MODES.find((entry) => entry === value.mode) ?? "single")
        : "single";
    return {
      version: 1,
      advanced: "advanced" in value && value.advanced === true,
      mode,
      edits,
    };
  } catch {
    return DEFAULT_COMPARISON;
  }
}

export function getScenarioPrice(
  mode: ChargingMode,
  entered: Readonly<Record<ScenarioField, string>>,
): { price: number; invalid: ScenarioField[] } {
  if (mode === "single") return { price: Number.NaN, invalid: [] };
  const share = comparisonNumber(entered.homeShare);
  const relevant: ScenarioField[] =
    mode === "mixed"
      ? [
          "homeShare",
          ...(share === 0 ? [] : (["homePrice"] as const)),
          ...(share === 100 ? [] : (["publicPrice"] as const)),
        ]
      : [mode === "home" ? "homePrice" : "publicPrice"];
  const invalid = relevant.filter(
    (field) => !acceptsComparisonValue(field, entered[field]),
  );
  if (invalid.length) return { price: Number.NaN, invalid };
  if (mode === "home" || (mode === "mixed" && share === 100)) {
    return { price: comparisonNumber(entered.homePrice), invalid };
  }
  if (mode === "public" || share === 0) {
    return { price: comparisonNumber(entered.publicPrice), invalid };
  }
  const home = comparisonNumber(entered.homePrice);
  const publicPrice = comparisonNumber(entered.publicPrice);
  const weighted = publicPrice + (home - publicPrice) * (share / 100);
  const price = Math.max(
    Math.min(home, publicPrice),
    Math.min(Math.max(home, publicPrice), weighted),
  );
  return { price, invalid };
}

export function comparisonConsumption(profile: VehicleProfile): {
  field: ConsumptionField;
  value: number;
} | null {
  let field: ConsumptionField;
  let value: number;
  if (profile.kind === "electric") {
    field = "electricConsumption";
    value = profile.electric.vehicle.consumptionKwhPer100Km;
  } else {
    const { fuel, consumptionPer100Km } = profile.combustion;
    if (fuel.startsWith("gasoline_") || fuel === "premium_gasoline_95_e5") {
      field = "gasolineConsumption";
    } else if (fuel === "diesel_a" || fuel === "premium_diesel") {
      field = "dieselConsumption";
    } else {
      return null;
    }
    value = consumptionPer100Km;
  }
  return acceptsComparisonValue(field, String(value)) ? { field, value } : null;
}
