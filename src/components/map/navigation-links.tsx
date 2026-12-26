// «Cómo llegar» de las fichas: Google Maps como acción principal y, debajo,
// Waze, Apple Maps y OpenStreetMap. Cada enlace se abre en una pestaña nueva
// (en el móvil, la aplicación si está instalada).

import {
  appleMapsDestinationUrl,
  googleMapsDestinationUrl,
  openStreetMapDirectionsUrl,
  wazeDestinationUrl,
} from "@/domain/navigation-links";
import type { Coordinates } from "@/domain/stations";

// Pictogramas propios de FuelShift. Los nombres identifican cada destino.
const APP_ICONS = {
  google: (
    <path d="M12 22S4 15 4 9a8 8 0 1 1 16 0c0 6-8 13-8 13Z" fill="#08795d" />
  ),
  waze: (
    <g fill="#185ca4">
      <path d="M3 11 6 5h12l3 6v6H3Z" />
      <circle cx="6" cy="18" r="2.4" />
      <circle cx="18" cy="18" r="2.4" />
      <path d="M6 11 8 7h8l2 4Z" fill="white" />
    </g>
  ),
  apple: (
    <g fill="none" stroke="#74389c" strokeWidth="2.1" strokeLinejoin="round">
      <path d="m2 5 7-2 6 3 7-2v15l-7 2-6-3-7 2Z M9 3v15M15 6v15" />
    </g>
  ),
};

export function AppIcon({ app }: { app: keyof typeof APP_ICONS }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className="size-5 shrink-0 rounded-md bg-white p-0.5"
      aria-hidden="true"
      focusable="false"
    >
      {APP_ICONS[app]}
      {app === "google" && <circle cx="12" cy="9" r="3" fill="white" />}
    </svg>
  );
}

const SECONDARY =
  "press text-ink-2 hover-fine:bg-mist inline-flex min-h-11 flex-1 items-center justify-center rounded-full px-3 text-[0.8125rem] font-bold shadow-[inset_0_0_0_1px_var(--line)]";

export function NavigationLinks({
  destination,
  origin,
}: {
  destination: Coordinates;
  origin: Coordinates | null;
}) {
  const others = [
    ["Waze", wazeDestinationUrl(destination), "waze"],
    ["Apple Maps", appleMapsDestinationUrl(destination), "apple"],
    ["OpenStreetMap", openStreetMapDirectionsUrl(destination, origin), null],
  ] as const;
  return (
    <div className="flex flex-col gap-2">
      <a
        href={googleMapsDestinationUrl(destination, origin)}
        target="_blank"
        rel="noreferrer"
        className="btn btn-primary"
      >
        <AppIcon app="google" />
        <span className="optical">Cómo llegar con Google Maps</span>
        <span className="sr-only"> (se abre en una pestaña nueva)</span>
      </a>
      <nav
        aria-label="Abrir en otra aplicación"
        className="flex flex-wrap gap-2"
      >
        {others.map(([label, href, app]) => (
          <a
            key={label}
            href={href}
            target="_blank"
            rel="noreferrer"
            className={`${SECONDARY} gap-1.5`}
          >
            {app && <AppIcon app={app} />}
            <span className="optical">{label}</span>
            <span className="sr-only"> (se abre en una pestaña nueva)</span>
          </a>
        ))}
      </nav>
    </div>
  );
}
