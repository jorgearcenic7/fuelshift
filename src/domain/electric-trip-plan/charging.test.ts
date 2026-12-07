import { describe, expect, it } from "vitest";
import {
  assessConnector,
  connectorConsistency,
  dcReference,
  estimateChargingSession,
  NO_DC_TIME_NOTICE,
} from "./index";
import { connector, vehicle } from "./test-fixtures";

describe("compatibilidad por conector real y carga estimada", () => {
  it("conserva los tres estados y adapta 1.1 sin inventar comprobaciones", () => {
    expect(connectorConsistency(connector())).toBe("consistent");
    expect(connectorConsistency(connector({ schemaVersion: "1.1.0" }))).toBe(
      "unverified",
    );
    const bad = connector({ schemaVersion: "1.1.0", powerInconsistent: true });
    expect(connectorConsistency(bad)).toBe("inconsistent");
    expect(assessConnector(vehicle(), bad)).toMatchObject({
      usable: false,
      reason: "inconsistent-power",
    });
    expect(estimateChargingSession(vehicle(), bad, 0, 1).status).toBe(
      "unavailable",
    );
    expect(
      assessConnector(
        vehicle(),
        connector({
          powerConsistency: "inconsistent",
          powerInconsistent: true,
        }),
      ),
    ).toMatchObject({ usable: false, reason: "inconsistent-power" });
  });
  it("no combina estándar compatible de una opción con potencia de otra", () => {
    const options = [
      connector({ maxPowerKw: null }),
      connector({ standard: "CHADEMO", maxPowerKw: 350 }),
    ];
    expect(options.map((c) => assessConnector(vehicle(), c).usable)).toEqual([
      false,
      false,
    ]);
    const otherEvse = connector({ evseId: "E2" });
    const result = assessConnector(vehicle(), otherEvse);
    expect(result.connector).toBe(otherEvse);
    expect(result.connector.provenance).toEqual(otherEvse.provenance);
  });
  it("AC apagado por defecto salvo declaración AC-only; ausencia DC no basta", () => {
    const ac = connector({
      standard: "IEC_62196_T2",
      powerType: "AC_3_PHASE",
      powerConsistency: "unverified",
      maxPowerKw: 22,
    });
    expect(assessConnector(vehicle(), ac)).toMatchObject({
      usable: false,
      reason: "ac-disabled",
    });
    expect(assessConnector(vehicle({ dcMaxPowerKw: null }), ac).usable).toBe(
      false,
    );
    expect(assessConnector(vehicle(), ac, true)).toMatchObject({
      usable: true,
      current: "AC",
      vehicleMaxKw: 11,
    });
    const acOnly = vehicle({
      acOnly: true,
      dcMaxPowerKw: null,
      chargeSeconds10To80: null,
      chargeTimeSource: null,
    });
    expect(assessConnector(acOnly, ac).usable).toBe(true);
    expect(assessConnector(acOnly, connector())).toMatchObject({
      usable: false,
      reason: "ac-only",
    });
    const result = estimateChargingSession(acOnly, ac, 0.1, 0.8);
    expect(result.status).toBe("estimated");
    if (result.status !== "estimated") throw new Error("sesión ausente");
    expect(result.reference).toBeNull();
    expect(result.activeSeconds).toBeCloseTo((42 / 0.9 / 11) * 3600);
    expect(result.warnings).not.toContain("estimated-without-10-80");
    const differentDc = estimateChargingSession(
      vehicle({ chargeSeconds10To80: 60, taperAtFull: 1 }),
      ac,
      0.1,
      0.8,
      true,
    );
    expect(differentDc).toMatchObject({
      activeSeconds: result.activeSeconds,
      reference: null,
    });
  });
  it("separa energía de red, batería, pérdidas y tiempo operativo una sola vez", () => {
    const result = estimateChargingSession(vehicle(), connector(), 0.1, 0.8);
    if (result.status !== "estimated") throw new Error("sesión ausente");
    expect(result.storedKwh).toBeCloseTo(42);
    expect(result.suppliedKwh).toBeCloseTo(46.6666666667);
    expect(result.lossesKwh).toBeCloseTo(4.6666666667);
    expect(result.activeSeconds).toBeCloseTo(1800);
    expect(result.operationalSeconds).toBe(180);
    expect(result.totalSeconds).toBeCloseTo(1980);
    expect(result.isChargingStop).toBe(true);
    expect(result.reference).toMatchObject({
      origin: "user-10-80",
      seconds10To80: 1800,
      source: "Tiempo aportado por el usuario",
    });
    expect(result.status).toBe("estimated");
  });
  it("avisa de supuestos, potencia sin verificar, lado desconocido y límites activos", () => {
    const v = vehicle({
      chargeSeconds10To80: null,
      chargeTimeSource: null,
      powerReferenceSide: "unknown",
    });
    expect(dcReference(v)).toMatchObject({
      referenceKw: 150,
      origin: "vehicle-max-assumption",
      notice: NO_DC_TIME_NOTICE,
    });
    const result = estimateChargingSession(
      v,
      connector({ powerConsistency: "unverified" }),
      0,
      0.5,
    );
    expect(result).toMatchObject({
      status: "estimated",
      warnings: [
        "model-not-manufacturer-curve",
        "assumed-90-percent-efficiency",
        "unknown-vehicle-power-reference-side",
        "unverified-connector-power",
        "estimated-without-10-80",
      ],
    });
    const limited = estimateChargingSession(
      vehicle({ dcMaxPowerKw: 50 }),
      connector(),
      0.1,
      0.8,
    );
    expect(limited).toMatchObject({ status: "estimated" });
    if (limited.status !== "estimated") throw new Error("sesión ausente");
    expect(limited.activeSeconds).toBeCloseTo(3360);
    expect(limited.warnings).toContain("10-80-exceeds-vehicle-limit");
    expect(
      estimateChargingSession(
        vehicle(),
        connector({ maxPowerKw: 50 }),
        0.1,
        0.8,
      ),
    ).toMatchObject({ activeSeconds: limited.activeSeconds });
  });
  it("no añade una parada ni 180 s para energía cero", () => {
    expect(
      estimateChargingSession(vehicle(), connector(), 0.5, 0.5),
    ).toMatchObject({
      storedKwh: 0,
      suppliedKwh: 0,
      lossesKwh: 0,
      activeSeconds: 0,
      operationalSeconds: 0,
      totalSeconds: 0,
      isChargingStop: false,
    });
    expect(() =>
      estimateChargingSession(vehicle(), connector(), 0.8, 0.2),
    ).toThrow();
    expect(() =>
      estimateChargingSession(vehicle(), connector(), NaN, 1),
    ).toThrow();
  });
  it.each([null, 0, -1, NaN, Infinity])(
    "no interpreta potencia ausente/inválida %s como lenta",
    (maxPowerKw) => {
      expect(
        assessConnector(vehicle(), connector({ maxPowerKw })),
      ).toMatchObject({ usable: false, reason: "missing-connector-power" });
    },
  );
  it("bloquea referencia de vehículo ausente y contradicciones de contrato", () => {
    expect(
      assessConnector(vehicle({ dcMaxPowerKw: null }), connector()),
    ).toMatchObject({ usable: false, reason: "missing-vehicle-power" });
    expect(() => dcReference(vehicle({ dcMaxPowerKw: null }))).toThrow();
    expect(() =>
      dcReference(
        vehicle({
          acOnly: true,
          dcMaxPowerKw: null,
          chargeSeconds10To80: null,
          chargeTimeSource: null,
        }),
      ),
    ).toThrow();
    for (const changes of [
      { powerConsistency: undefined },
      { powerInconsistent: true },
      { schemaVersion: "1.3.0" },
      { powerConsistency: "unknown" },
      { powerType: "AC_3_PHASE" },
      { powerType: "unknown" },
      { powerInconsistent: "false" },
      { connectorId: "" },
    ])
      expect(() =>
        assessConnector(vehicle(), connector(changes as never)),
      ).toThrow();
    expect(() =>
      assessConnector(vehicle(), connector(), "true" as unknown as boolean),
    ).toThrow();
  });
});
