import { AnalyticsInvite } from "@/components/analytics/analytics-invite";
import { AnalyticsPreferencesButton } from "@/components/analytics/analytics-preferences-button";

/** Páginas legales: pie del sitio y panel de atribución del mapa. */
export const LEGAL_LINKS = [
  ["/aviso-legal/", "Aviso legal"],
  ["/privacidad/", "Privacidad"],
  ["/cookies/", "Cookies"],
  ["/licencias/", "Créditos y licencias"],
] as const;

/** Pie mínimo de las páginas sin panel de atribución propio. */
export function SiteFooter() {
  return (
    <footer className="text-muted mx-auto flex max-w-3xl flex-wrap gap-x-4 gap-y-2 px-4 pt-4 pb-8 text-[0.75rem] sm:px-6">
      <AnalyticsInvite className="mb-3 w-full" />
      {LEGAL_LINKS.map(([href, label]) => (
        <a
          key={href}
          className="text-ink-2 font-semibold underline underline-offset-[3px]"
          href={href}
        >
          {label}
        </a>
      ))}
      <AnalyticsPreferencesButton />
    </footer>
  );
}
