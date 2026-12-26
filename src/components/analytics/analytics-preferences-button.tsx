"use client";

import { analyticsConsent } from "@/data/analytics-client";

import { useAnalyticsConsent } from "./use-analytics-consent";

const STATUS = {
  unknown: "Sin elegir: no se mide nada.",
  granted: "Aceptada.",
  denied: "Rechazada: no se mide nada.",
  signal: "Tu navegador envía Do Not Track o GPC: no se mide nada.",
} as const;

export function AnalyticsPreferencesButton({
  showStatus = false,
}: {
  showStatus?: boolean;
}) {
  const { state } = useAnalyticsConsent();
  if (state === "off") return null;
  if (!showStatus)
    return (
      <a
        className="text-ink-2 font-semibold underline underline-offset-[3px]"
        href="/privacidad/#analitica"
      >
        Preferencias de analítica
      </a>
    );
  return (
    <section aria-label="Analítica opcional" className="mt-3 space-y-2">
      <p>Estado: {STATUS[state]}</p>
      {state !== "signal" && (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn btn-soft min-h-11 flex-1"
            onClick={() => analyticsConsent.choose("denied")}
          >
            Rechazar
          </button>
          <button
            type="button"
            className="btn btn-soft min-h-11 flex-1"
            onClick={() => analyticsConsent.choose("granted")}
          >
            Aceptar
          </button>
        </div>
      )}
      {state === "granted" && (
        <p>
          Si rechazas, la página se recargará para detener Web Analytics cuando
          esté activo.
        </p>
      )}
    </section>
  );
}
