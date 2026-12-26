// Planificador de rutas: mapa a pantalla completa con buscador y panel del
// viaje. Toda la interacción ocurre en el navegador; el HTML estático solo
// contiene la estructura.
import type { Metadata } from "next";

import { pageMetadata } from "@/app/site-metadata";
import { SiteHeader } from "@/components/layout/site-header";
import { SkipLink } from "@/components/layout/skip-link";
import { MapResourceHints } from "@/components/map/map-resource-hints";
import { RoutePlannerApp } from "@/components/routes/route-planner-app";

export const metadata: Metadata = pageMetadata({
  title: "Planificador de rutas con repostaje o recarga | FuelShift",
  description:
    "Planifica rutas de combustión o eléctricas en España: precios oficiales de carburantes, catálogo RIPREE y estimaciones de batería y recarga.",
  path: "/rutas/",
});

export default function RutasPage() {
  return (
    <div>
      <MapResourceHints />
      <SkipLink />
      <SiteHeader active="rutas" />
      <RoutePlannerApp />
    </div>
  );
}
