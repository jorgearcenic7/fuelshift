import { preconnect, preload } from "react-dom";

import { EARLY_DATA_SCRIPT } from "@/data/early-data";

import { BASE_STYLE_URL, BASE_TILES_URL } from "./map-style";

/**
 * Lo que una página con mapa va a necesitar seguro, pedido desde el propio HTML:
 * la conexión y el estilo del mapa base y, en la portada, los datos oficiales.
 * Sin esto, cada cosa espera a que la anterior se descargue y se ejecute.
 */
export function MapResourceHints({
  earlyData = false,
}: {
  /** Adelanta también los datos oficiales (solo la portada). */
  earlyData?: boolean;
}) {
  preconnect(new URL(BASE_STYLE_URL).origin, { crossOrigin: "anonymous" });
  // El estilo y el índice de teselas que declara.
  for (const url of [BASE_STYLE_URL, BASE_TILES_URL])
    preload(url, { as: "fetch", crossOrigin: "anonymous" });
  return earlyData ? (
    <script
      // Texto fijo del propio código, sin datos externos.
      dangerouslySetInnerHTML={{ __html: EARLY_DATA_SCRIPT }}
    />
  ) : null;
}
