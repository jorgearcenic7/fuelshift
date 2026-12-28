import { describe, expect, it, vi } from "vitest";

import type { FeedbackSubmission } from "@/domain/feedback";

import {
  feedbackServiceConfig,
  FeedbackSendError,
  sendFeedback,
} from "./feedback-client";

const config = {
  url: "https://sugerencias.e2e.test",
  turnstileSiteKey: "clave",
};
const submission: FeedbackSubmission = {
  category: "idea",
  message: "Una idea con más de diez caracteres.",
  email: null,
  emailConsent: false,
  context: null,
  images: [],
  turnstileToken: "token",
};

describe("feedbackServiceConfig", () => {
  it("se desactiva sin URL o sin clave de Turnstile", () => {
    expect(feedbackServiceConfig(undefined, "clave")).toBeNull();
    expect(feedbackServiceConfig("https://a.example", undefined)).toBeNull();
  });

  it("solo acepta HTTPS sin parámetros ni fragmento", () => {
    expect(feedbackServiceConfig("http://a.example", "clave")).toBeNull();
    expect(feedbackServiceConfig("https://a.example/?x=1", "clave")).toBeNull();
    expect(feedbackServiceConfig("no es una url", "clave")).toBeNull();
    expect(feedbackServiceConfig("https://a.example/", "0x4AAA-b_c")).toEqual({
      url: "https://a.example",
      turnstileSiteKey: "0x4AAA-b_c",
    });
  });

  it("rechaza claves con caracteres inesperados", () => {
    expect(
      feedbackServiceConfig("https://a.example", "<script>"),
    ).toBeNull();
  });
});

describe("sendFeedback", () => {
  it("envía JSON sin credenciales a /sugerencias", async () => {
    const fetcher = vi.fn(async () => new Response(null, { status: 201 }));
    await sendFeedback(config, submission, fetcher);
    expect(fetcher).toHaveBeenCalledWith(
      "https://sugerencias.e2e.test/sugerencias",
      expect.objectContaining({
        method: "POST",
        credentials: "omit",
        body: JSON.stringify(submission),
      }),
    );
  });

  it.each([
    [403, "verification-failed"],
    [429, "rate-limited"],
    [503, "disabled"],
    [500, "unavailable"],
  ])("traduce HTTP %i a %s", async (status, code) => {
    const fetcher = vi.fn(async () => new Response(null, { status }));
    await expect(sendFeedback(config, submission, fetcher)).rejects.toEqual(
      new FeedbackSendError(code as FeedbackSendError["code"]),
    );
  });

  it("devuelve los errores por campo de un 400", async () => {
    const fetcher = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ error: "invalid", fields: { message: "Corto." } }),
          { status: 400 },
        ),
    );
    const error = await sendFeedback(config, submission, fetcher).catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(FeedbackSendError);
    expect((error as FeedbackSendError).fields).toEqual({ message: "Corto." });
  });

  it("un fallo de red es «unavailable»", async () => {
    const fetcher = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    await expect(sendFeedback(config, submission, fetcher)).rejects.toMatchObject(
      { code: "unavailable" },
    );
  });
});
