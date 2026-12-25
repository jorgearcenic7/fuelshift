import type { ReactNode } from "react";

import { FeedbackHeaderButton } from "@/components/feedback/feedback-triggers";

// brand/ es la fuente única del logotipo y queda fuera del alias @/ (src/).
// eslint-disable-next-line no-restricted-imports -- recurso de marca, no una capa
import logo from "../../../brand/fuelshift-logo-dark.svg";

// Enlaces HTML: la exportación estática no necesita un servidor de Next para
// resolver fragmentos RSC. El mapa y sus datos se cargan al visitar la ruta.
const MAP_HREF = "/";

// Solo la compilación E2E puede sustituir el destino y únicamente por el simulador.
const PRIVATE_ACCESS =
  process.env.NEXT_PUBLIC_ADMIN_E2E === "true"
    ? "https://admin.e2e.test/acceso"
    : "https://fuelshift-admin.jorgearcenic7.workers.dev/acceso";

// Next tipa las importaciones .svg como `any`; se fija la forma que entrega.
const LOGO: { src: string; width: number; height: number } = logo;

const ICON_PROPS = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
} as const;

const NAV_ITEMS: readonly {
  id: "mapa" | "rutas" | "comparador" | "estadisticas";
  href: string;
  label: string;
  icon: ReactNode;
}[] = [
  {
    id: "mapa",
    href: MAP_HREF,
    label: "Mapa",
    icon: (
      <svg {...ICON_PROPS} className="size-[1.375rem]">
        <path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2Z" />
        <path d="M9 4v14M15 6v14" />
      </svg>
    ),
  },
  {
    id: "rutas",
    href: "/rutas/",
    label: "Rutas",
    icon: (
      <svg {...ICON_PROPS} className="size-[1.375rem]">
        <circle cx="6" cy="19" r="2.5" />
        <circle cx="18" cy="5" r="2.5" />
        <path d="M8.5 19H16a3.5 3.5 0 0 0 0-7H8a3.5 3.5 0 0 1 0-7h7.5" />
      </svg>
    ),
  },
  {
    id: "comparador",
    href: "/comparador/",
    label: "Comparador",
    icon: (
      <svg {...ICON_PROPS} className="size-[1.375rem]">
        <path d="M12 3v18M5 7h14M5 7l-3 7a3 3 0 0 0 6 0L5 7ZM19 7l-3 7a3 3 0 0 0 6 0l-3-7ZM8 21h8" />
      </svg>
    ),
  },
  {
    id: "estadisticas",
    href: "/estadisticas/",
    label: "Estadísticas",
    icon: (
      <svg {...ICON_PROPS} className="size-[1.375rem]">
        <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
      </svg>
    ),
  },
];

type SectionId = (typeof NAV_ITEMS)[number]["id"];

export function SiteHeader({
  active = "mapa",
}: {
  /** `null` en páginas que no son una sección, como la de error. */
  active?: SectionId | null;
}) {
  return (
    <>
      <header className="site-header bg-night relative z-30 h-[var(--header-h)]">
        <div className="mx-auto grid h-full w-full grid-cols-[1fr_auto] items-center gap-2 px-4 md:grid-cols-[auto_minmax(0,1fr)_auto] md:px-5 lg:grid-cols-[1fr_auto_1fr]">
          <a
            className="press inline-flex h-11 items-center justify-self-start rounded-lg"
            href={MAP_HREF}
          >
            {/* Logotipo completo con el texto en trazados: no depende de la
                fuente de la web. Versión para fondo oscuro: «Fuel» en blanco y
                «Shift» en el verde del punto (ADR 0017). */}
            {/* eslint-disable-next-line @next/next/no-img-element -- exportación estática, SVG sin optimizar */}
            <img
              src={LOGO.src}
              width={LOGO.width}
              height={LOGO.height}
              alt="FuelShift"
              className="block h-9 w-auto shrink-0"
            />
          </a>
          {/* Escritorio y tableta: navegación en la cabecera. En móvil la
              misma navegación pasa a la barra inferior. */}
          <nav
            aria-label="Navegación principal"
            className="desktop-nav hidden items-center gap-1 justify-self-center md:flex"
          >
            {NAV_ITEMS.map(({ id, href, label, icon }) => (
              <a
                key={id}
                className={`nav-link group relative flex items-center px-2.5 text-[0.9375rem] font-bold transition-colors duration-150 lg:px-3.5 ${active === id ? "text-white" : "text-night-muted hover-fine:text-white"}`}
                href={href}
                aria-current={active === id ? "page" : undefined}
              >
                {icon}
                <span className="nav-label transition-colors duration-150">
                  {label}
                </span>
              </a>
            ))}
          </nav>
          <div className="flex items-center gap-2 justify-self-end">
            <FeedbackHeaderButton />
            <a
              href={PRIVATE_ACCESS}
              rel="nofollow noreferrer"
              aria-label="Acceso privado"
              title="Acceso privado"
              className="press text-night-muted hover-fine:text-white inline-flex size-11 items-center justify-center rounded-full"
            >
              <svg {...ICON_PROPS} className="size-5">
                <rect x="5" y="10" width="14" height="11" rx="2" />
                <path d="M8 10V7a4 4 0 0 1 8 0v3M12 15v2" />
              </svg>
            </a>
          </div>
        </div>
      </header>

      <nav
        aria-label="Navegación principal"
        className="tabbar fixed inset-x-0 bottom-0 z-50 grid grid-cols-4 border-t border-[rgb(15_29_46/8%)] bg-white/92 pb-[env(safe-area-inset-bottom)] backdrop-blur-[18px] backdrop-saturate-150 md:hidden"
      >
        {NAV_ITEMS.map(({ id, href, label, icon }) => (
          <a
            key={id}
            className={`press relative flex h-[var(--tabbar-h)] flex-col items-center justify-center gap-1 text-[0.75rem] font-bold ${active === id ? "text-night" : "text-muted"}`}
            href={href}
            aria-current={active === id ? "page" : undefined}
          >
            {icon}
            <span className="tab-label">{label}</span>
          </a>
        ))}
      </nav>
    </>
  );
}
