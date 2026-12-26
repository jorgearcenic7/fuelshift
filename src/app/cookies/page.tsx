// Cookies y almacenamiento del navegador. Resume lo que ya detalla Privacidad
// (tabla de conservación) para quien busca específicamente esta información.
import type { Metadata } from "next";

import { pageMetadata } from "@/app/site-metadata";
import { AnalyticsPreferencesButton } from "@/components/analytics/analytics-preferences-button";
import {
  LEGAL_LINK,
  LegalPage,
  LegalSection,
} from "@/components/layout/legal-page";

export const metadata: Metadata = pageMetadata({
  title: "Cookies y almacenamiento | FuelShift",
  description:
    "FuelShift no usa cookies propias. Qué guarda en tu navegador y cómo borrarlo.",
  path: "/cookies/",
});

export default function CookiesPage() {
  return (
    <LegalPage
      title="Cookies y almacenamiento"
      updatedAt="22 de diciembre de 2026"
      intro="FuelShift no instala cookies propias ni de publicidad. Algunas funciones guardan datos en el almacenamiento local de tu navegador; no salen de tu dispositivo."
    >
      <LegalSection id="local" title="Qué se guarda en tu navegador">
        <ul className="list-disc space-y-1 pl-5">
          <li>
            Hasta seis búsquedas geográficas seleccionadas, sin coordenadas.
            Puedes borrarlas en el mapa.
          </li>
          <li>Tus favoritos de gasolineras y puntos de recarga.</li>
          <li>Los perfiles de vehículo de Rutas y su perfil elegido.</li>
          <li>Los valores que cambias en el Comparador.</li>
          <li>Tu decisión sobre la analítica opcional, si eliges guardarla.</li>
        </ul>
        <p>
          Son necesarios para la función que usas o los creas tú. El detalle de
          cada dato y cuánto dura está en{" "}
          <a className={LEGAL_LINK} href="/privacidad/#conservacion">
            Privacidad, plazos de conservación
          </a>
          .
        </p>
      </LegalSection>

      <LegalSection id="terceros" title="Servicios de terceros">
        <p>
          Al enviar una sugerencia, Cloudflare Turnstile guarda un dato técnico
          en el almacenamiento local de challenges.cloudflare.com para comprobar
          que no eres un robot. El recuento de uso de FuelShift no usa cookies
          ni guarda nada en tu navegador. Cloudflare Web Analytics solo se
          activa si la aceptas y tampoco usa cookies.
        </p>
      </LegalSection>

      <LegalSection id="borrar" title="Cómo cambiarlo o borrarlo">
        <p>
          Puedes rechazar toda la medición en Privacidad cuando quieras. Para
          borrar todo lo demás, elimina los datos de este sitio desde la
          configuración de tu navegador.
        </p>
        <AnalyticsPreferencesButton />
      </LegalSection>
    </LegalPage>
  );
}
