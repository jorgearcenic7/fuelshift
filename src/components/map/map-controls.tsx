import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import type { Map as MapLibreMap, PaddingOptions } from "maplibre-gl";

import { TERRITORIES, type TerritoryId } from "@/domain/map/territories";

import { fitView, USER_INITIATED } from "./map-camera";

// Controles flotantes compartidos por los mapas de Mapa y Rutas: zoom y un
// selector discreto para volver a encuadrar España o saltar a un territorio
// insular o a Ceuta y Melilla. Se mantienen en móvil porque son la alternativa
// de un solo dedo al pellizco (WCAG 2.5.1).

export function MapControlButton({
  label,
  onClick,
  disabled = false,
  expanded,
  controls,
  buttonRef,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  expanded?: boolean;
  controls?: string;
  buttonRef?: React.Ref<HTMLButtonElement>;
  children: ReactNode;
}) {
  return (
    <button
      ref={buttonRef}
      type="button"
      className="map-control"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      aria-expanded={expanded}
      aria-controls={controls}
      title={label}
    >
      {children}
    </button>
  );
}

function TerritoryPicker({
  onSelect,
  children,
}: {
  onSelect: (territory: TerritoryId) => void;
  /** Botones de encuadre adicionales, en la misma pastilla. */
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listId = useId();

  useEffect(() => {
    if (!open) return;
    const root = rootRef.current;
    root?.querySelector<HTMLButtonElement>("[data-territory]")?.focus();
    const close = (event: PointerEvent) => {
      if (!root?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);

  function choose(territory: TerritoryId) {
    setOpen(false);
    onSelect(territory);
    buttonRef.current?.focus();
  }

  return (
    <div
      ref={rootRef}
      className="relative"
      onBlur={(event) => {
        // Al salir con el tabulador hacia otro control, la lista se cierra.
        // Sin destino (Safari no enfoca un botón al pulsarlo) no se cierra:
        // ya lo hace la pulsación fuera.
        const next = event.relatedTarget as Node | null;
        if (open && next && !event.currentTarget.contains(next)) {
          setOpen(false);
        }
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          event.stopPropagation();
          setOpen(false);
          buttonRef.current?.focus();
        }
      }}
    >
      <div className="map-control-group">
        <MapControlButton
          label="Encuadrar España o un territorio"
          onClick={() => setOpen((current) => !current)}
          expanded={open}
          controls={listId}
          buttonRef={buttonRef}
        >
          {/* Encuadre: cuatro esquinas alrededor de un punto. */}
          <svg
            viewBox="0 0 24 24"
            aria-hidden="true"
            className="size-5"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16" />
            <path d="M12 8.5c1.9 0 3.2 1.4 3.2 3.1 0 2.3-3.2 4.9-3.2 4.9s-3.2-2.6-3.2-4.9c0-1.7 1.3-3.1 3.2-3.1Z" />
          </svg>
        </MapControlButton>
        {children}
      </div>
      <div
        id={listId}
        role="group"
        aria-label="Encuadrar el mapa"
        className="map-territories"
        hidden={!open}
      >
        {TERRITORIES.map((territory) => (
          <button
            key={territory.id}
            type="button"
            data-territory={territory.id}
            className="map-territory press"
            onClick={() => choose(territory.id)}
          >
            {territory.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function MapControls({
  getMap,
  getPadding,
  onNavigate,
  className = "",
  children,
}: {
  getMap: () => MapLibreMap | null;
  /** Hueco libre de paneles para encuadrar un territorio. */
  getPadding?: () => PaddingOptions | number;
  /** Zoom o encuadre pedido por el usuario con estos botones. */
  onNavigate?: () => void;
  className?: string;
  /** Botones de encuadre adicionales, como «Ver todo el recorrido». */
  children?: ReactNode;
}) {
  return (
    <div
      className={`map-controls absolute z-10 flex flex-col gap-2 ${className}`}
    >
      <div className="map-control-group">
        <MapControlButton
          label="Acercar el mapa"
          onClick={() => {
            onNavigate?.();
            getMap()?.zoomIn(undefined, USER_INITIATED);
          }}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" className="size-5">
            <path
              d="M12 5v14M5 12h14"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
            />
          </svg>
        </MapControlButton>
        <MapControlButton
          label="Alejar el mapa"
          onClick={() => {
            onNavigate?.();
            getMap()?.zoomOut(undefined, USER_INITIATED);
          }}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" className="size-5">
            <path
              d="M5 12h14"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
            />
          </svg>
        </MapControlButton>
      </div>
      <TerritoryPicker
        onSelect={(id) => {
          const map = getMap();
          const territory = TERRITORIES.find((item) => item.id === id);
          if (!map || !territory) return;
          onNavigate?.();
          fitView(map, territory.bounds, getPadding?.());
        }}
      >
        {children}
      </TerritoryPicker>
    </div>
  );
}
