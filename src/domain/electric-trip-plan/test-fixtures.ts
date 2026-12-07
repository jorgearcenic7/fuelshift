// Fixtures exclusivamente sintéticas: no son perfiles ni tarifas oficiales.
import { createElectricVehicle, type ElectricVehicle } from "./vehicle";
import type { ElectricConnector } from "./connectors";
import type { PersonalTariff } from "./tariffs";

export const vehicle = (changes: Partial<ElectricVehicle> = {}) =>
  createElectricVehicle({
    usableCapacityKwh: 60,
    consumptionKwhPer100Km: 20,
    reserveStateOfCharge: 0.1,
    connectorStandards: ["IEC_62196_T2_COMBO", "IEC_62196_T2"],
    dcMaxPowerKw: 150,
    acMaxPowerKw: 11,
    acOnly: false,
    chargeSeconds10To80: 1800,
    chargeTimeSource: "Tiempo aportado por el usuario",
    powerReferenceSide: "vehicle-input",
    ...changes,
  });

export const connector = (
  changes: Partial<ElectricConnector> = {},
): ElectricConnector => ({
  siteId: "S1",
  evseId: "E1",
  connectorId: "1",
  operatorId: "ES*FSX",
  standard: "IEC_62196_T2_COMBO",
  powerType: "DC",
  maxPowerKw: 150,
  schemaVersion: "1.2.0",
  powerInconsistent: false,
  powerConsistency: "consistent",
  provenance: {
    source: "Fixture sintética",
    generation: "fixture-generation",
    retrievedAt: "2026-12-07T10:00:00Z",
  },
  ...changes,
});

export const tariff = (
  changes: Partial<PersonalTariff> = {},
): PersonalTariff => ({
  id: "user-general",
  scope: { kind: "general" },
  source: "Introducida por el usuario",
  currency: "EUR",
  energyUnit: "kWh",
  pricePerKwh: 0.3,
  sessionFeeEuros: 0,
  taxes: "included",
  otherCharges: "none",
  restrictions: "none",
  ...changes,
});
