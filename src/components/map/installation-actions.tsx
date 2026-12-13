"use client";

import { useState } from "react";

import { favoritesStore, type ToggleResult } from "@/data/favorites-store";
import { buildShareUrl } from "@/domain/share-link";

import { useFavorites } from "./use-favorites";

// Acciones de la ficha: favorito local, compartir y copiar la dirección.
// El enlace compartido solo lleva el identificador público de la instalación.

export type InstallationKind = "fuel" | "charging";

/** Lo que se usa de `navigator`; inyectable en las pruebas. */
export interface ShareNavigator {
  share?: (data: { title?: string; url?: string }) => Promise<void>;
  clipboard?: { writeText?: (text: string) => Promise<void> };
}

export type ShareOutcome = "shared" | "cancelled" | "copied" | "manual";

export async function copyText(
  nav: ShareNavigator | undefined,
  text: string,
): Promise<boolean> {
  if (typeof nav?.clipboard?.writeText !== "function") return false;
  try {
    await nav.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Web Share si existe; si falla (salvo cancelación), copia el enlace; si
 * tampoco hay portapapeles, la interfaz muestra el enlace para copiarlo.
 */
export async function shareLink(
  nav: ShareNavigator | undefined,
  data: { title: string; url: string },
): Promise<ShareOutcome> {
  if (typeof nav?.share === "function") {
    try {
      await nav.share(data);
      return "shared";
    } catch (error) {
      if ((error as { name?: unknown } | null)?.name === "AbortError")
        return "cancelled";
    }
  }
  return (await copyText(nav, data.url)) ? "copied" : "manual";
}

export const BLOCKED_MESSAGE =
  "No se pueden guardar favoritos en este navegador; se mantendrán hasta cerrar la página";

export function favoriteMessage(
  result: ToggleResult,
  status: "ready" | "blocked",
): string {
  if (result === "full") return "Favoritos llenos: elimina alguno";
  if (result === "invalid") return "No se puede guardar esta instalación";
  if (status === "blocked") return BLOCKED_MESSAGE;
  return result === "added" ? "Guardado en favoritos" : "Quitado de favoritos";
}

export interface ActionsFeedback {
  text: string;
  /** Enlace visible para copiarlo a mano cuando no hay portapapeles. */
  manualUrl?: string;
}

const BUTTON =
  "press inline-flex min-h-11 grow basis-0 items-center justify-center gap-1.5 rounded-xl px-3 pt-0.5 text-[0.8125rem] leading-tight font-extrabold transition-colors duration-150";

const TONES: Record<InstallationKind, { idle: string; pressed: string }> = {
  fuel: {
    idle: "bg-accent-soft text-accent-strong hover-fine:bg-[#dce8f7]",
    pressed: "bg-accent text-white hover-fine:bg-accent-strong",
  },
  // Violeta solo como acento de recarga.
  charging: {
    idle: "bg-[#f1ecfb] text-[#3b1d7d] hover-fine:bg-[#e7defa]",
    pressed: "bg-[#5a37a6] text-white hover-fine:bg-[#4a2b94]",
  },
};

function StarIcon({ filled }: { filled: boolean }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 24 24"
      className="size-4 shrink-0"
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth="2"
      strokeLinejoin="round"
    >
      <path d="m12 3 2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 16.8l-5.4 2.9 1.1-6.1-4.5-4.2 6.1-.8Z" />
    </svg>
  );
}

function ShareIcon() {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 24 24"
      className="size-4 shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M12 15V3m0 0L7.5 7.5M12 3l4.5 4.5" />
      <path d="M8 11H6a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6a2 2 0 0 0-2-2h-2" />
    </svg>
  );
}

function CopyIcon() {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 24 24"
      className="size-4 shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="8" y="8" width="12" height="12" rx="2" />
      <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
    </svg>
  );
}

/** Presentación sin estado propio; separada para probarla sin navegador. */
export function InstallationActionsView({
  kind,
  favorite,
  hasAddress,
  feedback,
  onToggleFavorite,
  onShare,
  onCopyAddress,
}: {
  kind: InstallationKind;
  favorite: boolean;
  hasAddress: boolean;
  feedback: ActionsFeedback | null;
  onToggleFavorite: () => void;
  onShare: () => void;
  onCopyAddress: () => void;
}) {
  const tone = TONES[kind];
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          aria-pressed={favorite}
          onClick={onToggleFavorite}
          className={`${BUTTON} ${favorite ? tone.pressed : tone.idle}`}
        >
          <StarIcon filled={favorite} />
          <span>
            {favorite ? "Quitar de favoritos" : "Guardar en favoritos"}
          </span>
        </button>
        <button
          type="button"
          onClick={onShare}
          className={`${BUTTON} ${tone.idle}`}
        >
          <ShareIcon />
          <span>Compartir</span>
        </button>
        {hasAddress ? (
          <button
            type="button"
            onClick={onCopyAddress}
            className={`${BUTTON} ${tone.idle}`}
          >
            <CopyIcon />
            <span>Copiar dirección</span>
          </button>
        ) : null}
      </div>
      <p
        role="status"
        aria-live="polite"
        className="text-ink-2 text-[0.8125rem] leading-5 empty:hidden"
      >
        {feedback?.text ?? ""}
      </p>
      {feedback?.manualUrl ? (
        <input
          type="text"
          readOnly
          value={feedback.manualUrl}
          aria-label="Enlace para compartir"
          onFocus={(event) => event.currentTarget.select()}
          className="border-line text-ink bg-surface min-h-11 w-full rounded-xl border px-3 text-base"
        />
      ) : null}
    </div>
  );
}

export function InstallationActions({
  installationKey,
  name,
  address,
  kind,
}: {
  /** Clave del mapa: id de gasolinera o `chargingKey(id)`. */
  installationKey: string;
  name: string;
  /** Dirección legible; sin ella no se ofrece copiarla. */
  address: string | null;
  kind: InstallationKind;
}) {
  const { has, toggle } = useFavorites();
  // El mensaje pertenece a una instalación: al cambiar de ficha no se arrastra.
  const [feedback, setFeedback] = useState<
    (ActionsFeedback & { key: string }) | null
  >(null);
  const show = (next: ActionsFeedback | null) =>
    setFeedback(next && { ...next, key: installationKey });

  const onToggleFavorite = () => {
    const result = toggle(installationKey);
    show({
      text: favoriteMessage(result, favoritesStore.getSnapshot().status),
    });
  };

  const onShare = async () => {
    const url = buildShareUrl(window.location.origin, installationKey);
    if (!url) {
      show({ text: "No se pudo crear el enlace" });
      return;
    }
    show(null);
    const outcome = await shareLink(navigator, { title: name, url });
    if (outcome === "copied") show({ text: "Enlace copiado" });
    else if (outcome === "manual")
      show({ text: "Copia este enlace:", manualUrl: url });
  };

  const onCopyAddress = async () => {
    if (!address) return;
    const copied = await copyText(navigator, address);
    show({
      text: copied ? "Dirección copiada" : "No se pudo copiar la dirección",
    });
  };

  return (
    <InstallationActionsView
      kind={kind}
      favorite={has(installationKey)}
      hasAddress={Boolean(address)}
      feedback={feedback?.key === installationKey ? feedback : null}
      onToggleFavorite={onToggleFavorite}
      onShare={() => void onShare()}
      onCopyAddress={() => void onCopyAddress()}
    />
  );
}
