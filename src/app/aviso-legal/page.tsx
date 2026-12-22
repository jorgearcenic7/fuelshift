// Aviso legal (art. 10 LSSI): titular, objeto, condiciones de uso, origen de
// los datos, responsabilidad, propiedad intelectual y ley aplicable.
import type { Metadata } from "next";

import { pageMetadata } from "@/app/site-metadata";
import {
  ExternalLink,
  LEGAL_LINK,
  LegalPage,
  LegalSection,
} from "@/components/layout/legal-page";
import { SITE_OWNER, SOURCE_REPOSITORY } from "@/domain/privacy-controller";

export const metadata: Metadata = pageMetadata({
  title: "Aviso legal | FuelShift",
  description:
    "Titular de FuelShift, condiciones de uso, origen de los datos y responsabilidad.",
  path: "/aviso-legal/",
});

export default function AvisoLegalPage() {
  return (
    <LegalPage
      title="Aviso legal"
      updatedAt="22 de diciembre de 2026"
      intro="FuelShift es una web gratuita, sin registro ni publicidad, para consultar los precios oficiales de los carburantes y los puntos de recarga en España, planificar repostajes en una ruta y comparar el gasto en energía."
    >
      <LegalSection id="titular" title="Titular">
        <ul className="list-disc space-y-1 pl-5">
          <li>Titular: {SITE_OWNER.name}.</li>
          {SITE_OWNER.taxId ? <li>NIF: {SITE_OWNER.taxId}.</li> : null}
          {SITE_OWNER.address ? (
            <li>Domicilio: {SITE_OWNER.address}.</li>
          ) : null}
          <li>
            Contacto:{" "}
            <a className={LEGAL_LINK} href={`mailto:${SITE_OWNER.contact}`}>
              {SITE_OWNER.contact}
            </a>
            .
          </li>
        </ul>
      </LegalSection>

      <LegalSection id="uso" title="Condiciones de uso">
        <p>
          Puedes usar FuelShift libremente para fines lícitos. No está permitido
          usarlo para dañar el servicio, saturarlo con peticiones automáticas ni
          eludir sus límites. Los datos que muestra proceden de fuentes abiertas
          y se pueden reutilizar con las condiciones de cada fuente, que se
          detallan en{" "}
          <a className={LEGAL_LINK} href="/licencias/">
            Créditos y licencias
          </a>
          .
        </p>
        <p>
          El código de FuelShift es abierto, con licencia MIT, y está publicado
          en <ExternalLink href={SOURCE_REPOSITORY}>GitHub</ExternalLink>.
        </p>
      </LegalSection>

      <LegalSection id="datos" title="Origen de los datos y responsabilidad">
        <p>
          Los precios son los que cada estación comunica al Ministerio para la
          Transición Ecológica y el Reto Demográfico (MITECO). Son orientativos:
          pueden haber cambiado o no coincidir con el del surtidor. Confirma
          siempre el precio antes de repostar.
        </p>
        <p>
          Los puntos de recarga proceden del registro oficial RIPREE, que no
          publica tarifas ni disponibilidad. Las rutas, los tiempos, los
          repostajes y los descansos son estimaciones: no sustituyen a la
          señalización, al estado real del tráfico ni a tu criterio al volante.
        </p>
        <p>
          FuelShift no vende carburante ni energía y no interviene en ninguna
          compra. No responde de las decisiones tomadas con esta información, de
          errores en los datos de origen ni de interrupciones del servicio.
        </p>
      </LegalSection>

      <LegalSection id="propiedad" title="Propiedad intelectual y marcas">
        <p>
          El nombre y el logotipo de FuelShift pertenecen a su titular. Las
          marcas y logotipos de las estaciones y operadores pertenecen a sus
          titulares; se muestran solo para identificar cada instalación, sin
          sugerir patrocinio ni relación comercial. Si eres titular de una marca
          y quieres que se retire, escribe al contacto indicado arriba.
        </p>
      </LegalSection>

      <LegalSection id="enlaces" title="Enlaces a otros sitios">
        <p>
          Los enlaces a otros servicios (por ejemplo, Google Maps, Waze, Apple
          Maps u OpenStreetMap) se abren fuera de FuelShift, con sus propias
          condiciones y políticas de privacidad.
        </p>
      </LegalSection>

      <LegalSection id="privacidad" title="Privacidad y cookies">
        <p>
          El tratamiento de datos personales se explica en{" "}
          <a className={LEGAL_LINK} href="/privacidad/">
            Privacidad
          </a>{" "}
          y el uso del almacenamiento del navegador, en{" "}
          <a className={LEGAL_LINK} href="/cookies/">
            Cookies y almacenamiento
          </a>
          .
        </p>
      </LegalSection>

      <LegalSection id="ley" title="Cambios y legislación aplicable">
        <p>
          Este aviso puede actualizarse; la fecha de arriba indica la última
          versión. Se rige por la legislación española.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
