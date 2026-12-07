import type { ConnectorIdentity } from "./connectors";
import type { ChargingSession } from "./charging";
import { nonNegative, text } from "./validation";

export type PersonalTariffScope =
  | { kind: "connector"; siteId: string; evseId: string; connectorId: string }
  | { kind: "operator"; operatorId: string }
  | { kind: "general" };

/** Datos locales aportados por el usuario; nunca se escriben en RIPREE. */
export interface PersonalTariff {
  id: string;
  scope: PersonalTariffScope;
  source: string;
  currency: string;
  energyUnit: string;
  /** null es desconocido; 0 solo es válido si se declara expresamente. */
  pricePerKwh: number | null;
  sessionFeeEuros: number | null;
  taxes: "included" | "excluded" | "unknown";
  otherCharges: "none" | "present" | "unknown";
  restrictions: "none" | "unsupported";
}

export type TariffIssue =
  | "unsupported-currency"
  | "unsupported-unit"
  | "missing-energy-price"
  | "unknown-session-fee"
  | "taxes-not-final"
  | "other-charges"
  | "unsupported-restrictions";

type AvailableTariff = PersonalTariff & {
  currency: "EUR";
  energyUnit: "kWh";
  pricePerKwh: number;
  sessionFeeEuros: number;
  taxes: "included";
  otherCharges: "none";
  restrictions: "none";
};

export type TariffResolution =
  | { status: "missing" }
  | { status: "ambiguous"; tariffIds: readonly string[] }
  | {
      status: "insufficient";
      tariffIds: readonly string[];
      issues: readonly TariffIssue[];
    }
  | {
      status: "available";
      tariffIds: readonly string[];
      tariff: AvailableTariff;
      label: "Tarifa personalizada";
      origin: "user";
    };

function rank(scope: PersonalTariffScope, target: ConnectorIdentity): number {
  switch (scope.kind) {
    case "general":
      return 1;
    case "operator":
      text(scope.operatorId, "operatorId");
      return scope.operatorId === target.operatorId ? 2 : 0;
    case "connector":
      for (const field of ["siteId", "evseId", "connectorId"] as const)
        text(scope[field], field);
      return scope.siteId === target.siteId &&
        scope.evseId === target.evseId &&
        scope.connectorId === target.connectorId
        ? 3
        : 0;
    default:
      throw new RangeError("scope: ámbito no admitido");
  }
}

function assertTariff(tariff: PersonalTariff): void {
  text(tariff.id, "tariff.id");
  text(tariff.source, "tariff.source");
  if (tariff.pricePerKwh !== null)
    nonNegative(tariff.pricePerKwh, "pricePerKwh");
  if (tariff.sessionFeeEuros !== null)
    nonNegative(tariff.sessionFeeEuros, "sessionFeeEuros");
  if (
    !["included", "excluded", "unknown"].includes(tariff.taxes) ||
    !["none", "present", "unknown"].includes(tariff.otherCharges) ||
    !["none", "unsupported"].includes(tariff.restrictions)
  )
    throw new RangeError("tariff: declaración no admitida");
}

function priceSignature(tariff: PersonalTariff): string {
  return JSON.stringify([
    tariff.currency,
    tariff.energyUnit,
    tariff.pricePerKwh,
    tariff.sessionFeeEuros,
    tariff.taxes,
    tariff.otherCharges,
    tariff.restrictions,
  ]);
}

/** Un ámbito específico insuficiente no se sustituye por uno general más barato. */
export function resolvePersonalTariff(
  target: ConnectorIdentity,
  tariffs: readonly PersonalTariff[],
): TariffResolution {
  for (const field of [
    "siteId",
    "evseId",
    "connectorId",
    "operatorId",
  ] as const)
    text(target[field], field);
  let best = 0;
  let selected: PersonalTariff[] = [];
  for (const tariff of tariffs) {
    const priority = rank(tariff.scope, target);
    if (!priority) continue;
    assertTariff(tariff);
    if (priority > best) {
      best = priority;
      selected = [tariff];
    } else if (priority === best) selected.push(tariff);
  }
  if (!selected.length) return { status: "missing" };
  selected.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const tariffIds = selected.map((t) => t.id);
  if (new Set(selected.map(priceSignature)).size > 1)
    return { status: "ambiguous", tariffIds };
  const tariff = selected[0];
  const issues: TariffIssue[] = [];
  if (tariff.currency !== "EUR") issues.push("unsupported-currency");
  if (tariff.energyUnit !== "kWh") issues.push("unsupported-unit");
  if (tariff.pricePerKwh === null) issues.push("missing-energy-price");
  if (tariff.sessionFeeEuros === null) issues.push("unknown-session-fee");
  if (tariff.taxes !== "included") issues.push("taxes-not-final");
  if (tariff.otherCharges !== "none") issues.push("other-charges");
  if (tariff.restrictions !== "none") issues.push("unsupported-restrictions");
  if (issues.length) return { status: "insufficient", tariffIds, issues };
  return {
    status: "available",
    tariffIds,
    tariff: {
      ...tariff,
      currency: "EUR",
      energyUnit: "kWh",
      pricePerKwh: tariff.pricePerKwh as number,
      sessionFeeEuros: tariff.sessionFeeEuros as number,
      taxes: "included",
      otherCharges: "none",
      restrictions: "none",
    },
    label: "Tarifa personalizada",
    origin: "user",
  };
}

export type ChargingQuote =
  | {
      status: "unpriced";
      resolution: Exclude<TariffResolution, { status: "available" }>;
    }
  | {
      status: "priced";
      currency: "EUR";
      energyEuros: number;
      sessionEuros: number;
      totalEuros: number;
      tariffIds: readonly string[];
      label: "Tarifa personalizada";
      origin: "user";
      valuation: "purchased-charge-only";
    };

/** Se factura energía suministrada, sin volver a aplicar η ni valorar batería inicial. */
export function quoteChargingSession(
  session: Pick<ChargingSession, "suppliedKwh">,
  resolution: TariffResolution,
): ChargingQuote {
  nonNegative(session.suppliedKwh, "suppliedKwh");
  if (resolution.status !== "available")
    return { status: "unpriced", resolution };
  const rate = nonNegative(resolution.tariff.pricePerKwh, "pricePerKwh");
  const fee = nonNegative(resolution.tariff.sessionFeeEuros, "sessionFeeEuros");
  if (
    resolution.tariff.currency !== "EUR" ||
    resolution.tariff.energyUnit !== "kWh" ||
    resolution.tariff.taxes !== "included" ||
    resolution.tariff.otherCharges !== "none" ||
    resolution.tariff.restrictions !== "none"
  )
    throw new RangeError("tariff: resolución insuficiente");
  const energyEuros = nonNegative(session.suppliedKwh * rate, "energyEuros");
  const sessionEuros = session.suppliedKwh > 0 ? fee : 0;
  return {
    status: "priced",
    currency: "EUR",
    energyEuros,
    sessionEuros,
    totalEuros: nonNegative(energyEuros + sessionEuros, "totalEuros"),
    tariffIds: resolution.tariffIds,
    label: resolution.label,
    origin: resolution.origin,
    valuation: "purchased-charge-only",
  };
}

/** La comparación debe cubrir todas las opciones, sin filtrar las que no tienen precio. */
export function canCompareChargingCosts(
  quotes: readonly ChargingQuote[],
): boolean {
  return (
    quotes.length > 0 && quotes.every((quote) => quote.status === "priced")
  );
}
