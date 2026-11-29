// Planificador de rutas: mapa a pantalla completa con buscador y panel del
// viaje. Toda la interacción ocurre en el navegador; el HTML estático solo
// contiene la estructura.
import type { Metadata } from "next";

import { pageMetadata } from "@/app/site-metadata";
import { SiteHeader } from "@/components/layout/site-header";
import { SkipLink } from "@/components/layout/skip-link";
import { RoutePlannerApp } from "@/components/routes/route-planner-app";

export const metadata: Metadata = pageMetadata({
  title: "Planificador de rutas con repostaje | FuelShift",
  description:
    "Calcula una ruta por carretera en España y compara dónde compensa repostar con precios oficiales de MITECO.",
  path: "/rutas/",
});

export default function RutasPage() {
  return (
    <div>
      <SkipLink />
      <SiteHeader active="rutas" />
      <RoutePlannerApp />
    </div>
  );
}
