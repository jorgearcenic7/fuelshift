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

/**
 * Iconos oficiales de cada aplicación, si el propietario los añade en
 * public/brands/navegacion/ desde los recursos de marca de cada empresa y
 * respetando sus normas de uso (ver docs/brand-logos.md). Mientras valgan
 * `null`, el botón muestra solo el nombre.
 */
export const APP_ICONS: Record<"google" | "waze" | "apple", string | null> = {
  google: null,
  waze: null,
  apple: null,
};

export function AppIcon({ src }: { src: string | null }) {
  if (!src) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- exportación estática, icono decorativo
    <img src={src} alt="" width={18} height={18} className="size-[1.125rem]" />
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
    ["Waze", wazeDestinationUrl(destination), APP_ICONS.waze],
    ["Apple Maps", appleMapsDestinationUrl(destination), APP_ICONS.apple],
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
        {APP_ICONS.google ? (
          <AppIcon src={APP_ICONS.google} />
        ) : (
          <RouteIcon className="size-4" />
        )}
        <span className="optical">Cómo llegar</span>
        <span className="sr-only">
          (Google Maps, se abre en una pestaña nueva)
        </span>
      </a>
      <nav aria-label="Abrir en otra aplicación" className="flex gap-2">
        {others.map(([label, href, icon]) => (
          <a
            key={label}
            href={href}
            target="_blank"
            rel="noreferrer"
            className={`${SECONDARY} gap-1.5`}
          >
            <AppIcon src={icon} />
            <span className="optical">{label}</span>
            <span className="sr-only"> (se abre en una pestaña nueva)</span>
          </a>
        ))}
      </nav>
    </div>
  );
}
