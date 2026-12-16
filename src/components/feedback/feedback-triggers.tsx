"use client";

// Accesos discretos al formulario de sugerencias. Sin servicio activo no se
// renderiza ninguno.

import { useFeedback, type OpenFeedbackOptions } from "./feedback-provider";

function SpeechIcon({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-4.6A8 8 0 1 1 21 12Z" />
    </svg>
  );
}

/** Cabecera: «Sugerencias» con icono; en pantallas estrechas, solo el icono con nombre accesible. */
export function FeedbackHeaderButton() {
  const { enabled, open } = useFeedback();
  if (!enabled) return null;
  return (
    <button
      type="button"
      className="press text-muted hover-fine:text-ink hover-fine:bg-mist inline-flex h-11 min-w-11 items-center justify-center gap-1.5 rounded-xl px-2.5 text-sm font-bold"
      onClick={(event) => open({}, event.currentTarget)}
      aria-label="Sugerencias"
      aria-haspopup="dialog"
    >
      <SpeechIcon className="size-5" />
      <span className="hidden lg:inline" aria-hidden="true">
        Sugerencias
      </span>
    </button>
  );
}

/** Enlace de texto dentro de un panel o ficha. */
export function FeedbackLink({
  children,
  options,
  className = "",
}: {
  children: string;
  options?: OpenFeedbackOptions;
  className?: string;
}) {
  const { enabled, open } = useFeedback();
  if (!enabled) return null;
  return (
    <button
      type="button"
      className={`text-accent hover-fine:underline inline-flex min-h-11 items-center gap-1.5 text-[0.8125rem] font-bold ${className}`}
      onClick={(event) => open(options, event.currentTarget)}
      aria-haspopup="dialog"
    >
      <SpeechIcon className="size-4" />
      {children}
    </button>
  );
}
