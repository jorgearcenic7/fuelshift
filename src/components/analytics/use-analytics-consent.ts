"use client";

import { useSyncExternalStore } from "react";

import { analyticsConsent } from "@/data/analytics-client";
import type { AnalyticsConsentState } from "@/data/analytics-consent";

// En el HTML estático el estado es "off": el aviso aparece tras hidratar, ya con
// la elección guardada en el navegador.
const serverState = (): AnalyticsConsentState => "off";
const serverPanel = () => false;

export function useAnalyticsConsent() {
  const state = useSyncExternalStore(
    analyticsConsent.subscribe,
    analyticsConsent.get,
    serverState,
  );
  const panelOpen = useSyncExternalStore(
    analyticsConsent.subscribe,
    analyticsConsent.isPanelOpen,
    serverPanel,
  );
  return { state, panelOpen };
}
