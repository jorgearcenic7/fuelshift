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

import { RouteIcon } from "./icons";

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
    ["Waze", wazeDestinationUrl(destination)],
    ["Apple Maps", appleMapsDestinationUrl(destination)],
    ["OpenStreetMap", openStreetMapDirectionsUrl(destination, origin)],
  ] as const;
  return (
    <div className="flex flex-col gap-2">
      <a
        href={googleMapsDestinationUrl(destination, origin)}
        target="_blank"
        rel="noreferrer"
        className="btn btn-primary"
      >
        <RouteIcon className="size-4" />
        <span className="optical">Cómo llegar</span>
        <span className="sr-only">
          (Google Maps, se abre en una pestaña nueva)
        </span>
      </a>
      <nav aria-label="Abrir en otra aplicación" className="flex gap-2">
        {others.map(([label, href]) => (
          <a
            key={label}
            href={href}
            target="_blank"
            rel="noreferrer"
            className={SECONDARY}
          >
            <span className="optical">{label}</span>
            <span className="sr-only"> (se abre en una pestaña nueva)</span>
          </a>
        ))}
      </nav>
    </div>
  );
}
