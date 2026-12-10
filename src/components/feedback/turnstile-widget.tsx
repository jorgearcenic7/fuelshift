// Widget de Cloudflare Turnstile (antispam sin rompecabezas). El script solo se
// descarga al abrir el formulario y si el servicio está activado. Cada token
// es de un solo uso y caduca a los 300 s: el formulario vuelve a montar el
// widget (cambiando su `key`) tras cada intento.
//
// Recuperación: Turnstile reintenta solo ante errores pasajeros y renueva el
// token caducado (`retry` y `refresh-expired` en "auto", sus valores por
// defecto). Si el script no llega o el widget informa de un error, el
// formulario lo explica y ofrece reintentar, que vuelve a montarlo.

import { useEffect, useRef } from "react";

const SCRIPT_URL =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
/** Sin respuesta del script en este tiempo, se ofrece reintentar. */
export const TURNSTILE_LOAD_TIMEOUT_MS = 10_000;

interface TurnstileApi {
  render: (
    element: HTMLElement,
    options: {
      sitekey: string;
      language?: string;
      action?: string;
      callback: (token: string) => void;
      "expired-callback": () => void;
      "timeout-callback": () => void;
      "error-callback": () => boolean;
    },
  ) => string;
  remove: (widgetId: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

export type TurnstileProblem = "load" | "challenge";

let scriptPromise: Promise<TurnstileApi> | null = null;

function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  scriptPromise ??= new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT_URL;
    script.async = true;
    const giveUp = () => {
      window.clearTimeout(timer);
      script.remove();
      // El siguiente intento vuelve a pedir el script.
      scriptPromise = null;
      reject(new Error("Turnstile no disponible"));
    };
    const timer = window.setTimeout(giveUp, TURNSTILE_LOAD_TIMEOUT_MS);
    script.onload = () => {
      window.clearTimeout(timer);
      if (window.turnstile) resolve(window.turnstile);
      else giveUp();
    };
    script.onerror = giveUp;
    document.head.append(script);
  });
  return scriptPromise;
}

export function TurnstileWidget({
  siteKey,
  onToken,
  onProblem,
}: {
  siteKey: string;
  /** Token válido, o `null` si caduca, se agota el tiempo o falla. */
  onToken: (token: string | null) => void;
  /** El script no cargó o el widget informó de un error. */
  onProblem: (problem: TurnstileProblem) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const callbacks = useRef({ onToken, onProblem });
  useEffect(() => {
    callbacks.current = { onToken, onProblem };
  }, [onToken, onProblem]);

  useEffect(() => {
    let widgetId: string | null = null;
    let cancelled = false;
    loadTurnstile()
      .then((api) => {
        if (cancelled || !containerRef.current) return;
        widgetId = api.render(containerRef.current, {
          sitekey: siteKey,
          language: "es",
          action: "sugerencia",
          callback: (token) => callbacks.current.onToken(token),
          "expired-callback": () => callbacks.current.onToken(null),
          // El propio widget se reinicia para un nuevo intento.
          "timeout-callback": () => callbacks.current.onToken(null),
          "error-callback": () => {
            callbacks.current.onToken(null);
            callbacks.current.onProblem("challenge");
            // Error atendido: Turnstile no lo vuelve a registrar en la consola.
            return true;
          },
        });
      })
      .catch(() => {
        if (!cancelled) callbacks.current.onProblem("load");
      });
    return () => {
      cancelled = true;
      if (widgetId !== null) window.turnstile?.remove(widgetId);
    };
  }, [siteKey]);

  return <div ref={containerRef} className="min-h-[65px]" />;
}
