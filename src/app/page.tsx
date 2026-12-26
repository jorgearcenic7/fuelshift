// Portada: el mapa de gasolineras con buscador, filtros y ranking, detrás de
// una pantalla de carga hasta tener la base mínima de la primera vista.
import { MapResourceHints } from "@/components/map/map-resource-hints";
import { MapBoot } from "@/components/map/map-boot";
import { SiteHeader } from "@/components/layout/site-header";
import { SkipLink } from "@/components/layout/skip-link";

export default function Home() {
  return (
    <div>
      <MapResourceHints earlyData />
      <MapBoot skipLink={<SkipLink />} header={<SiteHeader />} />
    </div>
  );
}
