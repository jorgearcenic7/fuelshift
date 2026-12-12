"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { trackAnalytics, webAnalyticsToken } from "@/data/analytics-client";
import { analyticsPage } from "@/domain/analytics";

/** Todo permanece inerte sin configuración explícita. No observa formularios ni URLs completas. */
export function AnalyticsProvider() {
  const pathname = usePathname();
  useEffect(() => {
    trackAnalytics({
      event: "page_view",
      page: analyticsPage(pathname),
      detail: "shown",
    });
  }, [pathname]);
  useEffect(() => {
    const token = webAnalyticsToken();
    if (
      !token ||
      navigator.doNotTrack === "1" ||
      (navigator as Navigator & { globalPrivacyControl?: boolean })
        .globalPrivacyControl
    )
      return;
    const script = document.createElement("script");
    script.src = "https://static.cloudflareinsights.com/beacon.min.js";
    script.defer = true;
    script.dataset.cfBeacon = JSON.stringify({ token, spa: true });
    document.body.appendChild(script);
    return () => {
      script.remove();
    };
  }, []);
  return null;
}
