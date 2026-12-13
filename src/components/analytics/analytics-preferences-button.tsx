"use client";

import { analyticsConsent } from "@/data/analytics-client";

import { useAnalyticsConsent } from "./use-analytics-consent";

const STATUS = {
  unknown: "Sin elegir: no se mide nada.",
  granted: "Aceptada.",
  denied: "Rechazada: no se mide nada.",
  signal: "Tu navegador envía Do Not Track o GPC: no se mide nada.",
} as const;

/**
 * Reabre el aviso para aceptar, rechazar o retirar el consentimiento. No se
 * muestra si el build no configura analítica.
 */
export function AnalyticsPreferencesButton({
  showStatus = false,
}: {
  showStatus?: boolean;
}) {
  const { state } = useAnalyticsConsent();
  if (state === "off") return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2">
      <button
        type="button"
        className="text-ink-2 font-semibold underline underline-offset-[3px]"
        onClick={() => analyticsConsent.openPanel()}
      >
        Preferencias de analítica
      </button>
      {showStatus ? <span>Estado: {STATUS[state]}</span> : null}
    </span>
  );
}
