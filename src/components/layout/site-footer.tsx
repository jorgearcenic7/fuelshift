import { AnalyticsPreferencesButton } from "@/components/analytics/analytics-preferences-button";

/** Pie mínimo de las páginas sin panel de atribución propio. */
export function SiteFooter() {
  return (
    <footer className="text-muted mx-auto flex max-w-3xl flex-wrap gap-x-4 gap-y-2 px-4 pt-4 pb-8 text-[0.75rem] sm:px-6">
      <a
        className="text-ink-2 font-semibold underline underline-offset-[3px]"
        href="/privacidad/"
      >
        Privacidad
      </a>
      <AnalyticsPreferencesButton />
    </footer>
  );
}
