// Origen y dispositivo de una visita, reducidos a categorías cerradas en el
// navegador: la dirección de procedencia y el modelo nunca salen de él.
import type { ANALYTICS_DETAILS } from "./analytics";

export type VisitSource = (typeof ANALYTICS_DETAILS)["visit_source"][number];
export type VisitDevice = (typeof ANALYTICS_DETAILS)["visit_device"][number];

const GOOGLE = /(^|\.)google\.[a-z.]{2,6}$/;
const SEARCH =
  /(^|\.)(bing\.com|duckduckgo\.com|ecosia\.org|yahoo\.com|qwant\.com|search\.brave\.com|yandex\.[a-z]{2,3})$/;
const SOCIAL =
  /(^|\.)(facebook\.com|instagram\.com|t\.co|x\.com|twitter\.com|linkedin\.com|lnkd\.in|reddit\.com|tiktok\.com|youtube\.com|whatsapp\.com|t\.me|telegram\.org|threads\.net|bsky\.app)$/;

/** `null` si se llega desde otra página de la propia web: no es una visita nueva. */
export function visitSource(
  referrer: string,
  ownHost: string,
): VisitSource | null {
  if (!referrer) return "direct";
  let host: string;
  try {
    host = new URL(referrer).hostname.toLowerCase();
  } catch {
    return "other";
  }
  if (host === ownHost) return null;
  if (GOOGLE.test(host)) return "google";
  if (SEARCH.test(host)) return "search";
  return SOCIAL.test(host) ? "social" : "other";
}

/** Tamaño y tipo de puntero, sin leer el agente de usuario. */
export function visitDevice(
  coarsePointer: boolean,
  shortestSide: number,
): VisitDevice {
  if (!coarsePointer) return "desktop";
  return shortestSide < 600 ? "mobile" : "tablet";
}
