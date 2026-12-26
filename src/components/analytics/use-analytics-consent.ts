"use client";

import { useSyncExternalStore } from "react";

import { analyticsConsent } from "@/data/analytics-client";
import type { AnalyticsConsentState } from "@/data/analytics-consent";

// En el HTML estático el estado es "off": las preferencias se muestran tras hidratar con
// la elección guardada en el navegador.
const serverState = (): AnalyticsConsentState => "off";
export function useAnalyticsConsent() {
  const state = useSyncExternalStore(
    analyticsConsent.subscribe,
    analyticsConsent.get,
    serverState,
  );
  return { state };
}
