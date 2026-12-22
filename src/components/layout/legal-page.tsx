// Maqueta común de las páginas legales (aviso legal, cookies, créditos): misma
// tipografía y anchura de lectura que Privacidad, cabecera y pie del sitio.

import type { ReactNode } from "react";

import { SiteFooter } from "./site-footer";
import { SiteHeader } from "./site-header";
import { SkipLink } from "./skip-link";

export const LEGAL_LINK =
  "text-accent hover:text-accent-strong font-medium underline underline-offset-2";

export function ExternalLink({
  href,
  children,
}: {
  href: string;
  children: ReactNode;
}) {
  return (
    <a className={LEGAL_LINK} href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  );
}

export function LegalSection({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="mt-10">
      <h2 id={id} className="text-ink text-xl font-semibold tracking-tight">
        {title}
      </h2>
      <div className="text-ink-2 mt-3 space-y-3 text-[0.9375rem] leading-7">
        {children}
      </div>
    </section>
  );
}

export function LegalPage({
  title,
  updatedAt,
  intro,
  children,
}: {
  title: string;
  updatedAt: string;
  intro: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="min-h-screen">
      <SkipLink />
      <SiteHeader active={null} />
      <main id="contenido" className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
        <h1 className="text-ink text-3xl font-semibold tracking-tight sm:text-4xl">
          {title}
        </h1>
        <p className="text-muted mt-2 text-sm">
          Última actualización: {updatedAt}.
        </p>
        <p className="text-ink-2 mt-6 text-[0.9375rem] leading-7">{intro}</p>
        {children}
      </main>
      <SiteFooter />
    </div>
  );
}
