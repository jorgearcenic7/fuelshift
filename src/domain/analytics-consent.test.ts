import { describe, expect, it } from "vitest";

import {
  ANALYTICS_CONSENT_MAX_AGE_MS,
  hasPrivacySignal,
  parseAnalyticsConsent,
  serializeAnalyticsConsent,
} from "./analytics-consent";

const NOW = Date.UTC(2026, 11, 13, 15, 30);

describe("consentimiento de analítica", () => {
  it("recuerda aceptar y rechazar, guardando solo el día", () => {
    for (const choice of ["granted", "denied"] as const) {
      const raw = serializeAnalyticsConsent(choice, NOW);
      expect(parseAnalyticsConsent(raw, NOW)).toBe(choice);
      expect(Object.keys(JSON.parse(raw)).sort()).toEqual([
        "choice",
        "decidedAt",
        "version",
      ]);
      expect(JSON.parse(raw).decidedAt).toBe(Date.UTC(2026, 11, 13));
    }
  });

  it("vuelve a preguntar a los 24 meses", () => {
    const raw = serializeAnalyticsConsent("granted", NOW);
    const day = Date.UTC(2026, 11, 13);
    expect(
      parseAnalyticsConsent(raw, day + ANALYTICS_CONSENT_MAX_AGE_MS - 1),
    ).toBe("granted");
    expect(
      parseAnalyticsConsent(raw, day + ANALYTICS_CONSENT_MAX_AGE_MS),
    ).toBeNull();
  });

  it("descarta valores ausentes, ajenos, de otra versión o con fecha futura", () => {
    for (const raw of [
      null,
      "",
      "sí",
      "null",
      "[]",
      JSON.stringify({ version: 2, choice: "granted", decidedAt: NOW }),
      JSON.stringify({ version: 1, choice: "quizá", decidedAt: NOW }),
      JSON.stringify({ version: 1, choice: "granted", decidedAt: "hoy" }),
      JSON.stringify({ version: 1, choice: "granted", decidedAt: NOW + 1 }),
    ]) {
      expect(parseAnalyticsConsent(raw, NOW)).toBeNull();
    }
  });

  it("DNT o GPC equivalen a no medir", () => {
    expect(hasPrivacySignal({ doNotTrack: "1" })).toBe(true);
    expect(hasPrivacySignal({ globalPrivacyControl: true })).toBe(true);
    expect(hasPrivacySignal({ doNotTrack: "0" })).toBe(false);
    expect(hasPrivacySignal({ doNotTrack: null })).toBe(false);
  });
});
