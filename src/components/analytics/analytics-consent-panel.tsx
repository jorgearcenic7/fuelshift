"use client";

// Aviso de la analítica opcional (ADR 0014). Propio y sin dependencias: una
// región no modal con «Rechazar» y «Aceptar» del mismo peso visual, como pide
// la AEPD para una única finalidad. Nada se mide antes de aceptar. Se reabre
// desde «Preferencias de analítica» para cambiar o retirar la elección.

import { useEffect, useId, useRef } from "react";

import {
  analyticsConsent,
  analyticsServiceConfig,
  webAnalyticsToken,
} from "@/data/analytics-client";
import type { AnalyticsChoice } from "@/domain/analytics-consent";

import { useAnalyticsConsent } from "./use-analytics-consent";

const STATE_LABEL: Record<AnalyticsChoice, string> = {
  granted: "aceptada",
  denied: "rechazada",
};

/** Qué se mide, según los servicios que configura el build. */
export function analyticsPurposeText(
  webAnalytics = webAnalyticsToken() !== null,
  events = analyticsServiceConfig() !== null,
): string {
  const parts = [
    webAnalytics ? "visitas y rendimiento" : null,
    events
      ? "uso de funciones, sin textos, ubicación ni identificadores"
      : null,
  ].filter(Boolean);
  return parts.join(" y ");
}

export function AnalyticsConsentPanel() {
  const { state, panelOpen } = useAnalyticsConsent();
  const headingId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const visible = state === "unknown" || (panelOpen && state !== "off");

  useEffect(() => {
    const panel = panelRef.current;
    if (!visible || !panel) return;
    // Rutas reserva el alto real del aviso en móvil, también al girar o ampliar texto.
    const measure = () =>
      document.body.style.setProperty(
        "--analytics-notice-height",
        `${Math.ceil(panel.getBoundingClientRect().height)}px`,
      );
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(panel);
    return () => {
      observer.disconnect();
      document.body.style.removeProperty("--analytics-notice-height");
    };
  }, [visible]);

  useEffect(() => {
    if (panelOpen) headingRef.current?.focus();
  }, [panelOpen]);

  // Rechazar con Web Analytics ya cargado recarga la página (analytics-client).
  const choose = (choice: AnalyticsChoice) => analyticsConsent.choose(choice);

  if (!visible) return null;

  return (
    <section
      ref={panelRef}
      aria-labelledby={headingId}
      className="consent-panel"
      role="region"
      onKeyDown={(event) => {
        if (event.key === "Escape" && panelOpen) analyticsConsent.closePanel();
      }}
    >
      <h2
        ref={headingRef}
        id={headingId}
        tabIndex={-1}
        className="text-ink text-[0.9375rem] font-bold outline-none"
      >
        Analítica opcional
      </h2>
      {state === "signal" ? (
        <p className="text-ink-2 mt-0.5 text-[0.8125rem] leading-[1.375]">
          Tu navegador indica que no quieres seguimiento (Do Not Track o Global
          Privacy Control). FuelShift respeta esa preferencia: no mide nada y no
          necesitas elegir.
        </p>
      ) : (
        <p className="text-ink-2 mt-0.5 text-[0.8125rem] leading-[1.375]">
          Si aceptas, medimos {analyticsPurposeText()} con Cloudflare. Puedes
          cambiar tu elección en Privacidad.{" "}
          <a
            className="text-accent hover:text-accent-strong font-semibold underline underline-offset-2"
            href="/privacidad/#analitica"
          >
            Más información
          </a>
          {state === "granted" || state === "denied" ? (
            <> Elección actual: {STATE_LABEL[state]}.</>
          ) : null}
          {state === "granted" && analyticsConsent.webAnalyticsLoaded() ? (
            <>
              {" "}
              Si rechazas, la página se recargará para detener Web Analytics.
            </>
          ) : null}
        </p>
      )}
      <div className="mt-2 flex flex-wrap gap-2">
        {state === "signal" ? null : (
          <>
            <button
              type="button"
              className="btn btn-soft min-h-11 flex-1 justify-center"
              onClick={() => choose("denied")}
            >
              Rechazar
            </button>
            <button
              type="button"
              className="btn btn-soft min-h-11 flex-1 justify-center"
              onClick={() => choose("granted")}
            >
              Aceptar
            </button>
          </>
        )}
        {panelOpen ? (
          <button
            type="button"
            className="btn btn-soft"
            onClick={() => analyticsConsent.closePanel()}
          >
            Cerrar
          </button>
        ) : null}
      </div>
    </section>
  );
}
