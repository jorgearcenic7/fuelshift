// Créditos y licencias: fuentes de datos, cartografía y programas que la web
// envía al navegador, con su aviso de copyright y licencia (MIT, BSD-3-Clause
// y OFL lo piden al redistribuir).
import type { Metadata } from "next";

import { pageMetadata } from "@/app/site-metadata";
import {
  ExternalLink,
  LegalPage,
  LegalSection,
} from "@/components/layout/legal-page";
import { SOURCE_REPOSITORY } from "@/domain/privacy-controller";

export const metadata: Metadata = pageMetadata({
  title: "Créditos y licencias | FuelShift",
  description:
    "Fuentes de datos, cartografía y programas de código abierto que usa FuelShift, con sus licencias.",
  path: "/licencias/",
});

type Credit = readonly [name: string, href: string, notice: string];

const DATA: readonly Credit[] = [
  [
    "Precios de carburantes: Ministerio para la Transición Ecológica y el Reto Demográfico (MITECO)",
    "https://catalogo.datosabiertos.miteco.gob.es/catalogo/es/dataset/902a266d-5ba2-4735-a378-45818ba5a4f4",
    "Datos abiertos, CC BY 4.0. FuelShift calcula medias, rankings e históricos a partir de ellos; no son estadísticas oficiales.",
  ],
  [
    "Puntos de recarga: registro RIPREE (MITECO)",
    "https://energia.serviciosmin.gob.es/Ripree/ExportarInstalaciones/Export",
    "CC BY 4.0.",
  ],
  [
    "Cartografía: OpenFreeMap, OpenMapTiles y colaboradores de OpenStreetMap",
    "https://www.openstreetmap.org/copyright",
    "Datos © colaboradores de OpenStreetMap, licencia ODbL; estilo y teselas de OpenMapTiles y OpenFreeMap.",
  ],
  [
    "Contornos de provincias: Natural Earth",
    "https://www.naturalearthdata.com/about/terms-of-use/",
    "Dominio público.",
  ],
  [
    "Direcciones y rutas: Geoapify",
    "https://www.geoapify.com/",
    "Servicio de Geoapify con datos © colaboradores de OpenStreetMap.",
  ],
  [
    "Logotipos de marcas de carburante: Wikimedia Commons",
    `${SOURCE_REPOSITORY}/blob/main/docs/brand-logos.md`,
    "Cada archivo y su régimen están documentados; las marcas pertenecen a sus titulares.",
  ],
];

const SOFTWARE: readonly Credit[] = [
  [
    "Next.js",
    "https://github.com/vercel/next.js/blob/canary/license.md",
    "Licencia MIT. Copyright (c) 2025 Vercel, Inc.",
  ],
  [
    "React y React DOM",
    "https://github.com/facebook/react/blob/main/LICENSE",
    "Licencia MIT. Copyright (c) Meta Platforms, Inc. and affiliates.",
  ],
  [
    "MapLibre GL JS",
    "https://github.com/maplibre/maplibre-gl-js/blob/main/LICENSE.txt",
    "Licencia BSD-3-Clause. Copyright (c) 2023, MapLibre contributors; incluye código Copyright (c) 2020, Mapbox.",
  ],
  [
    "Tipografía Overpass",
    "https://github.com/RedHatOfficial/Overpass/blob/master/LICENSE.md",
    "SIL Open Font License 1.1. Copyright 2021 The Overpass Project Authors.",
  ],
];

function CreditList({ items }: { items: readonly Credit[] }) {
  return (
    <ul className="list-disc space-y-2 pl-5">
      {items.map(([name, href, notice]) => (
        <li key={name}>
          <ExternalLink href={href}>{name}</ExternalLink>. {notice}
        </li>
      ))}
    </ul>
  );
}

export default function LicenciasPage() {
  return (
    <LegalPage
      title="Créditos y licencias"
      updatedAt="22 de diciembre de 2026"
      intro="FuelShift se construye con datos abiertos y programas de código abierto. Esta página reconoce su autoría y recoge sus licencias."
    >
      <LegalSection id="datos" title="Datos y cartografía">
        <CreditList items={DATA} />
      </LegalSection>
      <LegalSection id="programas" title="Programas que usa la web">
        <CreditList items={SOFTWARE} />
        <p>
          Las licencias completas acompañan a cada paquete. La lista exacta de
          dependencias y versiones está en el{" "}
          <ExternalLink href={`${SOURCE_REPOSITORY}/blob/main/package.json`}>
            repositorio
          </ExternalLink>
          .
        </p>
      </LegalSection>
      <LegalSection id="fuelshift" title="Código de FuelShift">
        <p>
          El código de FuelShift está publicado en{" "}
          <ExternalLink href={SOURCE_REPOSITORY}>GitHub</ExternalLink> con la{" "}
          <ExternalLink href={`${SOURCE_REPOSITORY}/blob/main/LICENSE`}>
            licencia de atribución de Jorge Arce Nicolás
          </ExternalLink>
          : se puede usar, modificar y vender, mostrando un crédito visible con
          su nombre y perfil de GitHub en las aplicaciones y servicios que lo
          incluyan. Las versiones publicadas antes con licencia MIT conservan
          esa licencia.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
