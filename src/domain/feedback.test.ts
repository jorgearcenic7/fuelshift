import { describe, expect, it } from "vitest";

import {
  emailError,
  FEEDBACK_LIMITS,
  messageError,
  normalizeMessage,
  prepareFeedback,
  prepareFeedbackContext,
  validateFeedback,
  EMAIL_CONSENT_ERROR,
} from "./feedback";

const valid = {
  category: "data-error" as const,
  message: "El precio del gasóleo no coincide con el surtidor.",
  email: "",
  emailConsent: false,
  context: {
    view: "/",
    filters: ["Combustible: Gasóleo A"],
    stationId: "12345",
  },
  turnstileToken: "token",
};

describe("validateFeedback", () => {
  it("acepta un envío válido y normaliza el correo vacío", () => {
    const result = validateFeedback(valid);
    expect(result).toEqual({
      ok: true,
      value: { ...valid, email: null, images: [] },
    });
  });

  it("exige entre 10 y 2000 caracteres visibles", () => {
    expect(messageError("corto")).toMatch(/al menos 10/);
    expect(messageError("     diez     ")).toMatch(/al menos 10/);
    expect(messageError("a".repeat(FEEDBACK_LIMITS.messageMax))).toBeNull();
    expect(messageError("a".repeat(FEEDBACK_LIMITS.messageMax + 1))).toMatch(
      // es-ES no agrupa los números de cuatro cifras.
      /superar 2000 caracteres/,
    );
    // Los emojis cuentan como un carácter, no como dos unidades UTF-16.
    expect(messageError("😀".repeat(10))).toBeNull();
  });

  it("elimina caracteres de control y unifica saltos de línea", () => {
    expect(normalizeMessage("  hola\u0000\r\nmundo\u0007  ")).toBe(
      "hola\nmundo",
    );
  });

  it("el correo es opcional pero, si se escribe, debe ser plausible", () => {
    expect(emailError("")).toBeNull();
    expect(emailError("persona@ejemplo.es")).toBeNull();
    expect(emailError("persona@ejemplo")).not.toBeNull();
    expect(emailError(`${"a".repeat(250)}@b.es`)).not.toBeNull();
  });

  it("rechaza categorías desconocidas y tokens ausentes", () => {
    const result = validateFeedback({
      ...valid,
      category: "queja",
      turnstileToken: "",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(Object.keys(result.errors).sort()).toEqual([
        "category",
        "turnstileToken",
      ]);
    }
  });

  it("el contexto es opcional", () => {
    const result = validateFeedback({ ...valid, context: null });
    expect(result.ok && result.value.context).toBeNull();
  });

  it.each([
    [
      "coordenadas en la vista",
      { view: "/?lat=40.4", filters: [], stationId: null },
    ],
    [
      "vista externa",
      { view: "https://otra.web/", filters: [], stationId: null },
    ],
    [
      "demasiados filtros",
      { view: "/", filters: Array(9).fill("x"), stationId: null },
    ],
    [
      "filtro no textual",
      { view: "/", filters: [{ lat: 40 }], stationId: null },
    ],
    [
      "identificador con espacios",
      { view: "/", filters: [], stationId: "a b" },
    ],
    ["campos ausentes", { view: "/" }],
  ])("rechaza un contexto con %s", (_, context) => {
    const result = validateFeedback({ ...valid, context });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.context).toBeDefined();
  });

  it("no acepta un cuerpo que no sea un objeto", () => {
    expect(validateFeedback("hola").ok).toBe(false);
    expect(validateFeedback(null).ok).toBe(false);
  });
});

describe("Unicode y límites compartidos", () => {
  it("cuenta tras normalizar a NFC y sustituye los sustitutos sueltos", () => {
    const decomposed = "e\u0301".repeat(FEEDBACK_LIMITS.messageMax);
    expect(decomposed.length).toBe(4000);
    expect(messageError(decomposed)).toBeNull();
    expect(normalizeMessage("hola \ud83d mundo \udc00")).toBe(
      "hola \ufffd mundo \ufffd",
    );
  });

  it("rechaza correos con controles o texto mal formado", () => {
    expect(emailError("a\u0001b@ejemplo.es")).not.toBeNull();
    expect(emailError("a\ud800@ejemplo.es")).not.toBeNull();
    expect(emailError("josé@ejemplo.es")).toBeNull();
  });

  it("solo acepta tokens ASCII imprimibles", () => {
    expect(
      validateFeedback({ ...valid, turnstileToken: "0.ab-C_d:e" }).ok,
    ).toBe(true);
    for (const token of ["con espacio", "ñ", "a\u0000"]) {
      const result = validateFeedback({ ...valid, turnstileToken: token });
      expect(result.ok).toBe(false);
    }
  });

  it("recorta cada filtro sin partir un emoji y resume los que sobran", () => {
    const context = prepareFeedbackContext({
      view: "/",
      filters: [
        ` ${"🔌".repeat(60)} `,
        "\u0007",
        ...Array.from({ length: 9 }, (_, index) => `Filtro ${index}`),
      ],
      stationId: null,
    });
    const [first] = context.filters;
    expect(first!.length).toBeLessThanOrEqual(FEEDBACK_LIMITS.filterMax);
    expect(first!.endsWith("…")).toBe(true);
    // Sin la mitad de un par sustituto antes de «…».
    expect(first).toBe(`${"🔌".repeat(39)}…`);
    expect(context.filters).toHaveLength(FEEDBACK_LIMITS.filtersMax);
    // 10 filtros con texto (el de control se descarta): 7 y el resumen de 3.
    expect(context.filters.at(-1)).toBe("+3 filtros más");
    expect(validateFeedback({ ...valid, context }).ok).toBe(true);
  });

  it("omite una vista o instalación fuera de formato en lugar de bloquear", () => {
    expect(
      prepareFeedbackContext({
        view: "/Ruta?x=1",
        filters: [],
        stationId: "id con espacios",
      }),
    ).toEqual({ view: "/", filters: [], stationId: null });
  });

  it("prepara el envío con el mismo texto que valida el Worker", () => {
    const prepared = prepareFeedback({
      category: "idea",
      message: "  Un mensaje\r\ncon salto  ",
      email: "  persona@ejemplo.es ",
      emailConsent: true,
      context: null,
      turnstileToken: "token",
    });
    expect(prepared).toEqual({
      category: "idea",
      message: "Un mensaje\ncon salto",
      email: "persona@ejemplo.es",
      emailConsent: true,
      context: null,
      images: [],
      turnstileToken: "token",
    });
    expect(validateFeedback(prepared)).toEqual({ ok: true, value: prepared });
  });

  it("el correo exige su consentimiento; sin correo no hace falta", () => {
    const withEmail = { ...valid, email: "persona@ejemplo.es" };
    expect(validateFeedback({ ...withEmail, emailConsent: false })).toEqual({
      ok: false,
      errors: { email: EMAIL_CONSENT_ERROR },
    });
    expect(validateFeedback({ ...withEmail, emailConsent: "sí" }).ok).toBe(
      false,
    );
    expect(
      validateFeedback({ ...withEmail, emailConsent: true }),
    ).toMatchObject({
      ok: true,
      value: { email: "persona@ejemplo.es", emailConsent: true },
    });
    // Marcar la casilla sin correo no se envía como consentimiento.
    expect(
      prepareFeedback({ ...valid, email: " ", emailConsent: true }),
    ).toMatchObject({ email: null, emailConsent: false });
    expect(validateFeedback({ ...valid, emailConsent: true })).toMatchObject({
      ok: true,
      value: { email: null, emailConsent: false },
    });
  });
});
