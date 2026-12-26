"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";

import {
  analyticsConsent,
  trackAnalytics,
  webAnalyticsToken,
} from "@/data/analytics-client";
import { analyticsPage } from "@/domain/analytics";
import { onceVisited } from "@/lib/prerender";

import { AnalyticsConsentPanel } from "./analytics-consent-panel";
import { useAnalyticsConsent } from "./use-analytics-consent";

/**
 * Todo permanece inerte sin configuración explícita y, con ella, hasta que la
 * persona acepta la analítica. No observa formularios ni URLs completas.
 */
export function AnalyticsProvider() {
  const pathname = usePathname();
  const granted = useAnalyticsConsent().state === "granted";

  useEffect(() => {
    if (!granted) return;
    trackAnalytics({
      event: "page_view",
      page: analyticsPage(pathname),
      detail: "shown",
    });
  }, [pathname, granted]);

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

  return <AnalyticsConsentPanel />;
}
