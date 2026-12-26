// Pantalla de carga del mapa. Se genera en el HTML estático con su CSS crítico
// en línea: se pinta antes de que llegue el JavaScript. El fondo es el azul
// noche de la barra superior (ADR 0017): al retirarse con un fundido de
// opacidad, la barra queda en su sitio y solo aparece el mapa. El contenido
// aparece con un retardo de 300 ms (solo CSS): en cargas rápidas no se ve. La
// regla de entrada es la misma en todas las fases: cambiarla reiniciaría la
// animación y el contenido parpadearía.
// Sin JavaScript, <noscript> la oculta para no tapar la página. Con
// JavaScript que no llega a hidratar (script bloqueado o con error), una
// animación CSS (oculta desde el 99 %: un redondeo no debe dejar la capa
// transparente tapando la página) la retira al cumplirse `maxWaitMs` desde que se pinta, la misma
// espera máxima del controlador; al hidratar, el modo deja de ser
// indeterminado y manda el controlador. Solo la usa MapBoot.
//
// El indicador es el propio icono: el trazo del símbolo es la barra de
// progreso. Antes de hidratar no hay nada medible y un tramo recorre la ruta
// (solo CSS). Después, el trazo solo avanza cuando termina un paso real; si el
// paso en curso no es medible (mapa base), se queda quieto y la actividad la
// indican el anillo de destino y el chip activo.

import { useEffect, useRef } from "react";

// brand/ es la fuente única del logotipo y queda fuera del alias @/ (src/).
// eslint-disable-next-line no-restricted-imports -- recurso de marca, no una capa
import logo from "../../../brand/fuelshift-logo-dark.svg";

import {
  BOOT_STEPS,
  SPLASH_TIMING,
  type BootStepKey,
  type BootStepState,
  type SplashPhase,
} from "./splash-controller";

// Next tipa las importaciones .svg como `any`; se fija la forma que entrega.
const LOGO: { src: string; width: number; height: number } = logo;

/** Ruta del símbolo (brand/fuelshift-icon.svg), en el viewBox de 64. */
const ROUTE = "M12 40.5H21C28 40.5 30 24.5 37 24.5H40";

// Wordmark: se recorta el logotipo oficial (viewBox 247,92 × 64) desde x = 80,
// a la derecha del icono, para no duplicar los trazados de las letras.
const SPLASH_CSS = `
.boot-splash{position:fixed;inset:0;z-index:100;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:1.5rem 1.5rem calc(3.5rem + env(safe-area-inset-bottom));background:#0b1f3a;color:#fff;text-align:center;transition:opacity ${SPLASH_TIMING.exitMs}ms ease-out}
.boot-splash[data-phase=leaving]{opacity:0;pointer-events:none}
.boot-splash[data-mode=indeterminate]{animation:boot-splash-escape ${SPLASH_TIMING.exitMs}ms ease-out ${SPLASH_TIMING.maxWaitMs}ms forwards}
.boot-splash__content{display:flex;flex-direction:column;align-items:center;gap:1.25rem;opacity:0;animation:boot-splash-in 200ms ease-out 300ms forwards}
.boot-splash__icon{display:block;width:120px;height:120px}
.boot-splash__progress{stroke-dasharray:100 100;transition:stroke-dashoffset 180ms linear}
.boot-splash__progress[data-empty]{opacity:0}
.boot-splash[data-mode=indeterminate] .boot-splash__progress{stroke-dasharray:26 100;opacity:1;animation:boot-splash-run 1.4s linear infinite}
.boot-splash__target{animation:boot-splash-beat 1.4s ease-in-out infinite}
.boot-splash__dot,.boot-splash__wave{opacity:0;transform-box:fill-box;transform-origin:center}
.boot-splash[data-phase=error] .boot-splash__target{animation:none;opacity:.3}
.boot-splash[data-complete] .boot-splash__target{display:none}
.boot-splash[data-complete] .boot-splash__dot{opacity:1;animation:boot-splash-bounce 420ms ease-out both}
.boot-splash[data-complete] .boot-splash__wave{animation:boot-splash-wave 900ms ease-out both}
.boot-splash__wordmark{display:block;width:126px;height:48px;overflow:hidden}
.boot-splash__wordmark img{display:block;width:186px;max-width:none;height:48px;margin-left:-60px}
.boot-splash__status{margin:0;max-width:22rem;font-size:15px;line-height:1.4;font-weight:600;color:#fff}
.boot-splash__hint{margin:.375rem 0 0;font-size:13px;line-height:1.4;color:#9fb3c8}
.boot-splash__steps{display:flex;flex-wrap:wrap;justify-content:center;gap:.5rem;margin:0;padding:0;list-style:none}
.boot-splash__step{display:inline-flex;align-items:center;gap:.375rem;padding:.25rem .625rem;border-radius:999px;font-size:13px;line-height:1.4;font-weight:600;background:rgb(255 255 255/8%);color:#c9d6e3}
.boot-splash__step::before{content:"";width:.375rem;height:.375rem;border-radius:50%;background:#7d93ab}
.boot-splash__step[data-state=active]{background:rgb(255 255 255/16%);color:#fff}
.boot-splash__step[data-state=active]::before{background:#fff;animation:boot-splash-beat 1.4s ease-in-out infinite}
.boot-splash__step[data-state=done]{background:rgb(52 211 153/14%);color:#a7f3d0}
.boot-splash__step[data-state=done]::before{background:#34d399}
.boot-splash__step[data-state=failed],.boot-splash__step[data-state=partial]{background:rgb(247 144 9/16%);color:#fcd9a8}
.boot-splash__step[data-state=failed]::before,.boot-splash__step[data-state=partial]::before{background:#f79009}
.boot-splash__sr{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}
.boot-splash__actions{display:flex;flex-wrap:wrap;justify-content:center;gap:.5rem;margin-top:1rem}
.boot-splash__foot{position:absolute;left:1.5rem;right:1.5rem;bottom:calc(1.25rem + env(safe-area-inset-bottom));margin:0;font-size:12px;line-height:1.4;color:#9fb3c8;opacity:0;animation:boot-splash-in 200ms ease-out 300ms forwards}
@keyframes boot-splash-in{to{opacity:1}}
@keyframes boot-splash-escape{99%,to{opacity:0;visibility:hidden}}
@keyframes boot-splash-run{from{stroke-dashoffset:36}to{stroke-dashoffset:-110}}
@keyframes boot-splash-beat{0%,100%{opacity:.3}50%{opacity:.95}}
@keyframes boot-splash-bounce{0%{transform:scale(0)}60%{transform:scale(1.35)}100%{transform:scale(1)}}
@keyframes boot-splash-wave{0%{opacity:.9;transform:scale(1)}100%{opacity:0;transform:scale(3.4)}}
@media (max-width:47.99rem){.boot-splash__icon{width:96px;height:96px}.boot-splash__wordmark{width:105px;height:40px}.boot-splash__wordmark img{width:155px;height:40px;margin-left:-50px}}
@media (prefers-reduced-motion:reduce){.boot-splash{transition-duration:150ms}.boot-splash__target,.boot-splash__step[data-state=active]::before{animation:none;opacity:.95}.boot-splash[data-mode=indeterminate] .boot-splash__progress{animation:none;opacity:0}.boot-splash[data-complete] .boot-splash__dot{animation:none;transform:none}.boot-splash__wave{display:none}}
`;

const STEP_TEXT: Record<BootStepState, string> = {
  pending: "pendiente",
  active: "en curso",
  done: "listo",
  partial: "incompleto",
  failed: "no disponible",
};

/** Avance medido tras hidratar; `null` en el HTML estático (indeterminado). */
export interface SplashProgress {
  value: number;
  text: string;
  steps: Record<BootStepKey, BootStepState>;
}

const STATIC_TEXT = "Preparando el mapa energético de España";

function BrandIcon({
  progress,
  className,
}: {
  progress: number | null;
  className: string;
}) {
  return (
    <svg
      className={className}
      viewBox="0 0 64 64"
      aria-hidden="true"
      focusable="false"
    >
      {/* Mismo contorno que brand/fuelshift-logo-dark.svg: el icono se
          distingue del fondo azul noche. */}
      <rect
        x="0.5"
        y="0.5"
        width="63"
        height="63"
        rx="14.5"
        fill="#0B1F3A"
        stroke="rgb(255 255 255 / 22%)"
      />
      <g
        transform="translate(32 32) scale(0.9) translate(-32 -32)"
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d={ROUTE} stroke="#FFFFFF" strokeOpacity="0.14" strokeWidth="7" />
        <path
          className="boot-splash__progress"
          d={ROUTE}
          pathLength={100}
          stroke="#FFFFFF"
          strokeWidth="7"
          data-empty={progress === 0 ? "" : undefined}
          style={{ strokeDashoffset: 100 - (progress ?? 0) }}
        />
        <circle
          className="boot-splash__target"
          cx="51.5"
          cy="24.5"
          r="3.9"
          stroke="#FFFFFF"
          strokeWidth="1.5"
        />
        <circle
          className="boot-splash__wave"
          cx="51.5"
          cy="24.5"
          r="4.6"
          stroke="#22C55E"
          strokeWidth="1.5"
        />
        <circle
          className="boot-splash__dot"
          cx="51.5"
          cy="24.5"
          r="4.6"
          fill="#22C55E"
        />
      </g>
    </svg>
  );
}

export function BootSplash({
  phase,
  completed,
  error,
  progress,
  onRetry,
  onSkip,
}: {
  phase: Exclude<SplashPhase, "done">;
  /** Pasó por el cierre: el punto verde sigue durante el fundido. */
  completed: boolean;
  error: string | null;
  progress: SplashProgress | null;
  onRetry: () => void;
  onSkip: () => void;
}) {
  const retryRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (phase === "error") retryRef.current?.focus();
  }, [phase]);

  const statusText = progress?.text ?? STATIC_TEXT;

  return (
    <>
      <div
        className="boot-splash"
        data-phase={phase}
        data-mode={progress ? "determinate" : "indeterminate"}
        data-complete={completed ? "" : undefined}
        // La aplicación aún no es interactiva: la pantalla actúa como diálogo.
        role={phase === "leaving" ? undefined : "dialog"}
        aria-modal={phase === "leaving" ? undefined : true}
        aria-label={STATIC_TEXT}
        aria-hidden={phase === "leaving" ? true : undefined}
      >
        <style dangerouslySetInnerHTML={{ __html: SPLASH_CSS }} />
        <div className="boot-splash__content">
          {phase === "error" ? (
            <BrandIcon
              className="boot-splash__icon"
              progress={progress?.value ?? 0}
            />
          ) : (
            <div
              role="progressbar"
              aria-label={STATIC_TEXT}
              aria-valuemin={progress ? 0 : undefined}
              aria-valuemax={progress ? 100 : undefined}
              aria-valuenow={progress?.value}
              aria-valuetext={progress ? statusText : undefined}
            >
              <BrandIcon
                className="boot-splash__icon"
                progress={progress?.value ?? null}
              />
            </div>
          )}
          <span className="boot-splash__wordmark">
            {/* eslint-disable-next-line @next/next/no-img-element -- exportación estática: mismo archivo que la cabecera */}
            <img
              src={LOGO.src}
              width={LOGO.width}
              height={LOGO.height}
              alt="FuelShift"
            />
          </span>
          {phase === "error" ? (
            <div role="alert">
              <p className="boot-splash__status">
                No se pudieron cargar los precios de carburantes
              </p>
              {error ? <p className="boot-splash__hint">{error}</p> : null}
              <div className="boot-splash__actions">
                <button
                  ref={retryRef}
                  type="button"
                  className="btn btn-primary"
                  onClick={onRetry}
                >
                  Reintentar
                </button>
                <button type="button" className="btn btn-soft" onClick={onSkip}>
                  Continuar sin precios
                </button>
              </div>
            </div>
          ) : (
            <div>
              <p className="boot-splash__status" aria-live="polite">
                {statusText}
              </p>
              {phase === "slow" ? (
                <>
                  <p className="boot-splash__hint">
                    Está tardando más de lo normal…
                  </p>
                  <div className="boot-splash__actions">
                    <button
                      type="button"
                      className="btn btn-soft"
                      onClick={onSkip}
                    >
                      Entrar sin esperar
                    </button>
                  </div>
                </>
              ) : null}
            </div>
          )}
          <ul className="boot-splash__steps" aria-label="Pasos de la carga">
            {BOOT_STEPS.map(({ key, label }) => {
              const state = progress?.steps[key] ?? "pending";
              return (
                <li key={key} className="boot-splash__step" data-state={state}>
                  {label}
                  <span className="boot-splash__sr">
                    {`: ${STEP_TEXT[state]}`}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
        <p className="boot-splash__foot">
          Precios oficiales de carburantes y puntos de recarga en España
        </p>
      </div>
      <noscript
        dangerouslySetInnerHTML={{
          __html: "<style>.boot-splash{display:none}</style>",
        }}
      />
    </>
  );
}
