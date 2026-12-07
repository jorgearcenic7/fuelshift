import { describe, expect, it } from "vitest";
import {
  canCompareChargingCosts,
  estimateChargingSession,
  quoteChargingSession,
  resolvePersonalTariff,
  type PersonalTariff,
} from "./index";
import { connector, tariff, vehicle } from "./test-fixtures";

const target = connector();
const specific = {
  kind: "connector" as const,
  siteId: target.siteId,
  evseId: target.evseId,
  connectorId: target.connectorId,
};

describe("tarifas personales y suficiencia", () => {
  it("prioriza conector, operador, general sin usar cercanía ni IDs locales aislados", () => {
    const general = tariff({ id: "G" });
    const operator = tariff({
      id: "O",
      scope: { kind: "operator", operatorId: target.operatorId },
      pricePerKwh: 0.4,
    });
    const exact = tariff({ id: "C", scope: specific, pricePerKwh: 0.5 });
    expect(
      resolvePersonalTariff(target, [general, operator, exact]),
    ).toMatchObject({
      status: "available",
      tariffIds: ["C"],
      origin: "user",
      label: "Tarifa personalizada",
    });
    expect(
      resolvePersonalTariff({ ...target, evseId: "otro" }, [
        general,
        operator,
        exact,
      ]),
    ).toMatchObject({ tariffIds: ["O"] });
    expect(
      resolvePersonalTariff({ ...target, operatorId: "otro", siteId: "otro" }, [
        general,
        operator,
        exact,
      ]),
    ).toMatchObject({ tariffIds: ["G"] });
    expect(
      resolvePersonalTariff({ ...target, siteId: "otro" }, [exact]).status,
    ).toBe("missing");
    expect(
      resolvePersonalTariff({ ...target, operatorId: "otro" }, [operator])
        .status,
    ).toBe("missing");
  });
  it("no elige arbitrariamente entre reglas contradictorias del mismo ámbito", () => {
    const a = tariff({ id: "A" });
    const b = tariff({ id: "B", sessionFeeEuros: 1 });
    expect(resolvePersonalTariff(target, [b, a])).toEqual({
      status: "ambiguous",
      tariffIds: ["A", "B"],
    });
    expect(
      resolvePersonalTariff(target, [tariff({ id: "Z" }), a]),
    ).toMatchObject({ status: "available", tariffIds: ["A", "Z"] });
    expect(
      resolvePersonalTariff(target, [
        a,
        tariff({ scope: specific, otherCharges: "unknown" }),
      ]),
    ).toMatchObject({ status: "insufficient", issues: ["other-charges"] });
  });
  it.each([
    [{ currency: "USD" }, "unsupported-currency"],
    [{ energyUnit: "MJ" }, "unsupported-unit"],
    [{ pricePerKwh: null }, "missing-energy-price"],
    [{ sessionFeeEuros: null }, "unknown-session-fee"],
    [{ taxes: "excluded" }, "taxes-not-final"],
    [{ taxes: "unknown" }, "taxes-not-final"],
    [{ otherCharges: "unknown" }, "other-charges"],
    [{ otherCharges: "present" }, "other-charges"],
    [{ restrictions: "unsupported" }, "unsupported-restrictions"],
  ])("no certifica precio incompleto: %o", (changes, issue) => {
    const resolved = resolvePersonalTariff(target, [
      tariff(changes as Partial<PersonalTariff>),
    ]);
    expect(resolved).toMatchObject({ status: "insufficient", issues: [issue] });
    expect(quoteChargingSession({ suppliedKwh: 10 }, resolved).status).toBe(
      "unpriced",
    );
  });
  it("ausencia y ambigüedad no se convierten en cero ni en alternativa económica", () => {
    const missing = resolvePersonalTariff(target, []);
    const ambiguous = resolvePersonalTariff(target, [
      tariff(),
      tariff({ id: "otra", pricePerKwh: 1 }),
    ]);
    expect(quoteChargingSession({ suppliedKwh: 10 }, missing)).toEqual({
      status: "unpriced",
      resolution: missing,
    });
    expect(quoteChargingSession({ suppliedKwh: 10 }, ambiguous).status).toBe(
      "unpriced",
    );
    expect(canCompareChargingCosts([])).toBe(false);
    const priced = quoteChargingSession(
      { suppliedKwh: 1 },
      resolvePersonalTariff(target, [tariff()]),
    );
    expect(canCompareChargingCosts([priced])).toBe(true);
    expect(
      canCompareChargingCosts([
        priced,
        quoteChargingSession({ suppliedKwh: 10 }, missing),
      ]),
    ).toBe(false);
  });
  it("factura solo E_red y una sesión, sin η doble ni coste ficticio del viaje entero", () => {
    const session = estimateChargingSession(vehicle(), target, 0.1, 0.8);
    if (session.status !== "estimated") throw new Error("sesión ausente");
    const resolved = resolvePersonalTariff(target, [
      tariff({ sessionFeeEuros: 2 }),
    ]);
    const quote = quoteChargingSession(session, resolved);
    expect(quote).toMatchObject({
      status: "priced",
      currency: "EUR",
      sessionEuros: 2,
      totalEuros: 16,
      valuation: "purchased-charge-only",
      origin: "user",
    });
    if (quote.status !== "priced") throw new Error("precio ausente");
    expect(quote.energyEuros).toBeCloseTo(14, 10);
    expect(quoteChargingSession({ suppliedKwh: 0 }, resolved)).toMatchObject({
      status: "priced",
      energyEuros: 0,
      sessionEuros: 0,
      totalEuros: 0,
    });
    expect(
      quoteChargingSession(
        session,
        resolvePersonalTariff(target, [
          tariff({ pricePerKwh: 0, sessionFeeEuros: 0 }),
        ]),
      ),
    ).toMatchObject({ status: "priced", totalEuros: 0 });
  });
  it("conserva una instantánea del precio y no altera datos ni reglas", () => {
    const original = tariff();
    const targetBefore = JSON.stringify(target);
    const resolution = resolvePersonalTariff(target, [original]);
    original.pricePerKwh = 100;
    expect(quoteChargingSession({ suppliedKwh: 10 }, resolution)).toMatchObject(
      { totalEuros: 3 },
    );
    expect(JSON.stringify(target)).toBe(targetBefore);
  });
  it("rechaza números inválidos y declaraciones fuera del contrato", () => {
    for (const bad of [NaN, Infinity, -1]) {
      expect(() =>
        resolvePersonalTariff(target, [tariff({ pricePerKwh: bad })]),
      ).toThrow();
      expect(() =>
        resolvePersonalTariff(target, [tariff({ sessionFeeEuros: bad })]),
      ).toThrow();
      expect(() =>
        quoteChargingSession({ suppliedKwh: bad }, { status: "missing" }),
      ).toThrow();
    }
    for (const changes of [
      { id: "" },
      { source: "" },
      { taxes: "bad" },
      { otherCharges: "bad" },
      { restrictions: "bad" },
      { scope: { kind: "bad" } },
    ])
      expect(() =>
        resolvePersonalTariff(target, [tariff(changes as never)]),
      ).toThrow();
    const resolved = resolvePersonalTariff(target, [tariff()]);
    if (resolved.status !== "available") throw new Error("tarifa ausente");
    expect(() =>
      quoteChargingSession({ suppliedKwh: Infinity }, resolved),
    ).toThrow();
    expect(() =>
      quoteChargingSession(
        { suppliedKwh: Number.MAX_VALUE },
        {
          ...resolved,
          tariff: { ...resolved.tariff, pricePerKwh: Number.MAX_VALUE },
        },
      ),
    ).toThrow();
    expect(() =>
      quoteChargingSession(
        { suppliedKwh: 1 },
        {
          ...resolved,
          tariff: { ...resolved.tariff, currency: "USD" as "EUR" },
        },
      ),
    ).toThrow();
  });
});
