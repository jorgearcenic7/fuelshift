"use client";

import { useEffect, useState } from "react";

import { analyticsConsent, webAnalyticsToken } from "@/data/analytics-client";
import {
  ANALYTICS_INVITE_KEY,
  parseAnalyticsConsent,
  serializeAnalyticsConsent,
} from "@/domain/analytics-consent";

import { useAnalyticsConsent } from "./use-analytics-consent";

function dismissed(): boolean {
  try {
    const raw = localStorage.getItem(ANALYTICS_INVITE_KEY);
    return parseAnalyticsConsent(raw, Date.now()) !== null;
  } catch {
    return false;
  }
}

/**
 * Invitación a activar Web Analytics, dentro del contenido y sin tapar nada.
 * «No, gracias» solo la descarta: el recuento propio, que no requiere
 * aceptación, se rechaza en Privacidad y el texto lo dice (ADR 0021).
 */
export function AnalyticsInvite({ className = "" }: { className?: string }) {
  const { state } = useAnalyticsConsent();
  const [phase, setPhase] = useState<"hidden" | "ask" | "thanks">("hidden");

  useEffect(() => {
    // La elección se lee tras hidratar: el HTML estático no la conoce.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (webAnalyticsToken() && !dismissed()) setPhase("ask");
  }, []);

  if (phase === "thanks" && state === "granted")
    return (
      <p role="status" className={`text-ink-2 text-[0.8125rem] ${className}`}>
        Gracias. Puedes cambiarlo en{" "}
        <a className="underline" href="/privacidad/#analitica">
          Privacidad
        </a>
        .
      </p>
    );
  if (phase !== "ask" || state !== "unknown") return null;

  return (
    <section
      aria-label="Ayuda a mejorar FuelShift"
      className={`bg-mist rounded-xl px-3.5 py-3 ${className}`}
    >
      <p className="text-ink text-[0.875rem] font-bold">
        ¿Nos ayudas a mejorar FuelShift?
      </p>
      <p className="text-ink-2 mt-0.5 text-[0.8125rem] leading-[1.125rem]">
        Permite que Cloudflare mida visitas, navegador y velocidad, sin cookies.
        El recuento básico de uso ya está activo y puedes detenerlo en{" "}
        <a className="font-semibold underline" href="/privacidad/#analitica">
          Privacidad
        </a>
        .
      </p>
      <div className="mt-2 flex gap-2">
        <button
          type="button"
          className="btn btn-soft min-h-11 flex-1 justify-center"
          onClick={() => {
            try {
              localStorage.setItem(
                ANALYTICS_INVITE_KEY,
                serializeAnalyticsConsent("denied", Date.now()),
              );
            } catch {
              // Sin almacenamiento, el descarte vale solo para esta página.
            }
            setPhase("hidden");
          }}
        >
          No, gracias
        </button>
        <button
          type="button"
          className="btn btn-soft min-h-11 flex-1 justify-center"
          onClick={() => {
            setPhase("thanks");
            analyticsConsent.choose("granted");
          }}
        >
          Aceptar
        </button>
      </div>
    </section>
  );
}
