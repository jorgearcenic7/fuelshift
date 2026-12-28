"use client";
import { trackAnalytics } from "@/data/analytics-client";
import { analyticsPage } from "@/domain/analytics";

// Un único formulario de sugerencias por página. Cabecera, pie del panel y
// fichas lo abren con `useFeedback().open(...)`; la página aporta los filtros
// activos con `useFeedbackFilters`. Sin servicio configurado no se muestra
// ningún acceso (`enabled` falso) ni se monta el formulario.

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import {
  feedbackImagesAllowed,
  feedbackServiceConfig,
  sendFeedback,
  type FeedbackServiceConfig,
} from "@/data/feedback-client";
import {
  prepareFeedbackContext,
  type FeedbackCategory,
  type FeedbackContext,
} from "@/domain/feedback";

import { FeedbackDialog, type FeedbackSubmit } from "./feedback-dialog";
import { normalizeView } from "./feedback-context";

export interface OpenFeedbackOptions {
  category?: FeedbackCategory;
  /** Instalación de la ficha desde la que se abre. */
  stationId?: string | null;
}

interface FeedbackApi {
  enabled: boolean;
  /**
   * `opener` recibe el foco al cerrar. Se pasa explícitamente: Safari no enfoca
   * un botón al pulsarlo con el ratón.
   */
  open: (options?: OpenFeedbackOptions, opener?: HTMLElement | null) => void;
  setFilters: (filters: string[]) => void;
}

const FeedbackApiContext = createContext<FeedbackApi>({
  enabled: false,
  open: () => undefined,
  setFilters: () => undefined,
});

export const useFeedback = () => useContext(FeedbackApiContext);

/** Publica los filtros activos de la página mientras está montada. */
export function useFeedbackFilters(filters: readonly string[]) {
  const { setFilters } = useFeedback();
  const key = filters.join("\u0000");
  useEffect(() => {
    setFilters(key === "" ? [] : key.split("\u0000"));
    return () => setFilters([]);
  }, [key, setFilters]);
}

const BUILD_CONFIG = feedbackServiceConfig();

export function FeedbackProvider({
  children,
  config = BUILD_CONFIG,
}: {
  children: ReactNode;
  config?: FeedbackServiceConfig | null;
}) {
  const [request, setRequest] = useState<
    (OpenFeedbackOptions & { context: FeedbackContext; nonce: number }) | null
  >(null);
  const filtersRef = useRef<string[]>([]);
  const openerRef = useRef<HTMLElement | null>(null);
  const nonce = useRef(0);

  const open = useCallback(
    (options: OpenFeedbackOptions = {}, opener?: HTMLElement | null) => {
      if (config)
        trackAnalytics({
          event: "feedback_used",
          page: analyticsPage(window.location.pathname),
          detail: "opened",
        });
      openerRef.current =
        opener ??
        (document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null);
      nonce.current += 1;
      setRequest({
        ...options,
        nonce: nonce.current,
        // Ya recortado a los límites del Worker: se enseña lo que se envía.
        context: prepareFeedbackContext({
          view: normalizeView(window.location.pathname),
          filters: [...filtersRef.current],
          stationId: options.stationId ?? null,
        }),
      });
    },
    [config],
  );

  const close = useCallback(() => setRequest(null), []);

  // El foco vuelve al acceso desde el que se abrió, ya con el diálogo cerrado:
  // mientras es modal, el resto de la página no puede recibirlo.
  const isOpen = request !== null;
  useEffect(() => {
    if (isOpen) return;
    openerRef.current?.focus();
    openerRef.current = null;
  }, [isOpen]);

  const setFilters = useCallback((filters: string[]) => {
    filtersRef.current = filters;
  }, []);

  const submit = useCallback<FeedbackSubmit>(
    async (submission) => {
      if (!config) throw new Error("Servicio desactivado");
      const page = analyticsPage(window.location.pathname);
      try {
        const saved = await sendFeedback(config, submission);
        trackAnalytics({ event: "feedback_used", page, detail: "submitted" });
        return saved;
      } catch (error) {
        trackAnalytics({ event: "feedback_used", page, detail: "failed" });
        throw error;
      }
    },
    [config],
  );

  const imagesAllowed = useCallback(
    async () => (config ? feedbackImagesAllowed(config) : 0),
    [config],
  );

  const api = useMemo<FeedbackApi>(
    () => ({ enabled: config !== null, open, setFilters }),
    [config, open, setFilters],
  );

  return (
    <FeedbackApiContext.Provider value={api}>
      {children}
      {config ? (
        <FeedbackDialog
          // Un formulario limpio en cada apertura.
          key={request?.nonce ?? 0}
          open={request !== null}
          onClose={close}
          context={
            request?.context ?? { view: "/", filters: [], stationId: null }
          }
          initialCategory={request?.category}
          turnstileSiteKey={config.turnstileSiteKey}
          submit={submit}
          imagesAllowed={imagesAllowed}
        />
      ) : null}
    </FeedbackApiContext.Provider>
  );
}
