// Contexto automático de una sugerencia, tal como se enseña al usuario antes
// de enviarlo. Solo vista, filtros por nombre e instalación: sin ubicaciones.

import type { FeedbackContext } from "@/domain/feedback";

const VIEW_LABELS: Record<string, string> = {
  "/": "Mapa",
  "/rutas/": "Rutas",
  "/comparador/": "Comparador",
  "/estadisticas/": "Estadísticas",
  "/privacidad/": "Privacidad",
};

/** Ruta normalizada con barra final, como la exportación estática. */
export function normalizeView(pathname: string): string {
  const path = pathname.split(/[?#]/)[0] || "/";
  const withSlash = path.endsWith("/") ? path : `${path}/`;
  return /^\/[a-z0-9/-]*$/.test(withSlash) ? withSlash.slice(0, 40) : "/";
}

export function viewLabel(view: string): string {
  return VIEW_LABELS[view] ?? view;
}

/** Líneas legibles del contexto que se enviará. */
export function describeContext(
  context: FeedbackContext,
): { label: string; value: string }[] {
  return [
    { label: "Vista", value: viewLabel(context.view) },
    {
      label: "Filtros",
      value:
        context.filters.length > 0 ? context.filters.join(" · ") : "Ninguno",
    },
    ...(context.stationId
      ? [{ label: "Instalación", value: context.stationId }]
      : []),
  ];
}
