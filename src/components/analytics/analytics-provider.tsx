"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

import {
  analyticsConsent,
  trackAnalytics,
  webAnalyticsToken,
} from "@/data/analytics-client";
import { isCountable } from "@/data/analytics-consent";
import { analyticsPage } from "@/domain/analytics";
import { visitDevice, visitSource } from "@/domain/analytics-visit";
import { onceVisited } from "@/lib/prerender";

import { useAnalyticsConsent } from "./use-analytics-consent";

/**
 * Todo permanece inerte sin configuración explícita. Con ella, el recuento
 * propio funciona salvo rechazo y Web Analytics espera a que se acepte. No observa formularios ni URLs completas.
 */
export function AnalyticsProvider() {
  const pathname = usePathname();
  const { state } = useAnalyticsConsent();
  const granted = state === "granted";
  const counting = isCountable(state);
  const visitCounted = useRef(false);

  useEffect(() => {
    if (!counting) return;
    trackAnalytics({
      event: "page_view",
      page: analyticsPage(pathname),
      detail: "shown",
    });
    if (visitCounted.current) return;
    visitCounted.current = true;
    const [navigation] = performance.getEntriesByType("navigation");
    // Recargar o volver atrás conserva el referente: no es otra visita.
    if (
      navigation &&
      ["reload", "back_forward"].includes(
        (navigation as PerformanceNavigationTiming).type,
      )
    )
      return;
    const source = visitSource(document.referrer, window.location.hostname);
    if (!source) return;
    const page = analyticsPage(pathname);
    trackAnalytics({ event: "visit_source", page, detail: source });
    trackAnalytics({
      event: "visit_device",
      page,
      detail: visitDevice(
        window.matchMedia("(pointer: coarse)").matches,
        Math.min(window.screen.width, window.screen.height),
      ),
    });
  }, [pathname, counting]);

  useEffect(() => {
    const token = webAnalyticsToken();
    // Solo tras aceptar (sin DNT/GPC) y una vez por carga de página.
    if (!granted || !token || !analyticsConsent.granted()) return;
    if (analyticsConsent.webAnalyticsLoaded()) return;
    return onceVisited(() => {
      if (!analyticsConsent.granted() || analyticsConsent.webAnalyticsLoaded())
        return;
      const script = document.createElement("script");
      script.src = "https://static.cloudflareinsights.com/beacon.min.js";
      script.defer = true;
      script.dataset.cfBeacon = JSON.stringify({ token, spa: true });
      document.body.appendChild(script);
      analyticsConsent.markWebAnalyticsLoaded();
    });
  }, [granted]);

  return null;
}
