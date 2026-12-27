"use client";

import { SiteHeader } from "@/components/layout/site-header";

/**
 * Aviso para fallos inesperados de una página. Recarga el documento completo
 * para recuperar también los archivos de un despliegue posterior.
 */
export default function ErrorPage() {
  return (
    <div className="min-h-screen">
      <SiteHeader active={null} />
      <main
        id="contenido"
        className="mx-auto max-w-xl px-4 py-16 text-center sm:px-6 sm:py-24"
      >
        <div role="alert">
          <h1 className="text-ink text-3xl font-semibold tracking-tight sm:text-4xl">
            Algo ha fallado
          </h1>
          <p className="text-muted mt-3 text-sm leading-6">
            No hemos podido mostrar esta página. Vuelve a cargarla para
            continuar.
          </p>
        </div>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="bg-accent hover:bg-accent-strong mt-8 inline-flex h-11 items-center justify-center rounded-[0.625rem] px-5 text-sm font-semibold text-white transition-colors"
        >
          Volver a cargar
        </button>
        <p className="mt-6 text-sm">
          {/* Navegación completa: descarta el estado que ha fallado. */}
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a
            href="/"
            className="text-accent hover:text-accent-strong font-medium underline underline-offset-2"
          >
            Ir al mapa
          </a>
        </p>
      </main>
    </div>
  );
}
