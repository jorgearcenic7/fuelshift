// Plantilla común de todas las páginas: idioma, metadatos y estilos globales.
import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import type { ReactNode } from "react";

import "maplibre-gl/dist/maplibre-gl.css";
import "./globals.css";

import { FeedbackProvider } from "@/components/feedback/feedback-provider";
import { NavigationHints } from "@/components/layout/navigation-hints";
import { AnalyticsProvider } from "@/components/analytics/analytics-provider";

import { pageMetadata, SITE_NAME, SITE_URL } from "./site-metadata";

// Overpass (OFL) autoalojada: solo el subconjunto latino y el eje de peso
// recortado a lo que se usa (400–800). Un único archivo variable de ~29 KB;
// el navegador no pide nada a terceros. Véase fonts/README.md.
const overpass = localFont({
  src: "./fonts/overpass-latin-wght-400-800.woff2",
  weight: "400 800",
  style: "normal",
  display: "swap",
  variable: "--font-overpass",
});

// Son también los metadatos del mapa, la página de inicio.
export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  applicationName: SITE_NAME,
  // Iconos y manifiesto del paquete de marca, servidos desde public/. El .ico
  // incluye 16, 32 y 48 px; se declara 32x32, el tamaño recomendado.
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "32x32" },
      { url: "/favicon.svg", type: "image/svg+xml" },
    ],
    apple: "/apple-touch-icon.png",
  },
  manifest: "/site.webmanifest",
  ...pageMetadata({
    title: "Mapa de gasolineras | FuelShift",
    description:
      "Consulta gasolineras y precios oficiales de carburantes publicados por MITECO en España.",
    path: "/",
  }),
};

export const viewport: Viewport = {
  themeColor: "#0b1f3a",
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="es" className={overpass.variable}>
      <body>
        {/* Sugerencias: sin servicio configurado no añade nada a la página. */}
        <FeedbackProvider>{children}</FeedbackProvider>
        <AnalyticsProvider />
        <NavigationHints />
      </body>
    </html>
  );
}
