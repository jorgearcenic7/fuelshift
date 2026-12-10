// Portada: el mapa de gasolineras con buscador, filtros y ranking, detrás de
// una pantalla de carga hasta tener la base mínima de la primera vista.
import { MapBoot } from "@/components/map/map-boot";
import { SiteHeader } from "@/components/layout/site-header";
import { SkipLink } from "@/components/layout/skip-link";

export default function Home() {
  return (
    <div>
      <MapBoot skipLink={<SkipLink />} header={<SiteHeader />} />
    </div>
  );
}
