import { useState, type RefObject } from "react";

import { LocateIcon } from "@/components/map/icons";
import { GeoapifyAttribution } from "@/components/refuel/geoapify-attribution";
import type { AddressSuggestion } from "@/data/road-routing/worker-client";
import { quantityUnit } from "@/domain/refuel/economics";
import { ROUTING_API_LIMITS } from "@/domain/refuel/routing-api";
import {
  placeLabel,
  shortPlaceLabel,
  type TripPlace,
} from "@/domain/routes/places";
import type { RouteVehicle } from "@/domain/routes/vehicle";
import { FUEL_LABELS } from "@/domain/stations";

import { PlaceField } from "./place-field";

// Buscador flotante: salida, destino, intercambio, vehículo y cálculo. En
// móvil, tras calcular, se reduce a una sola línea para dejar sitio al mapa.

const decimal = (value: number) => String(value).replace(".", ",");

/** Depósito, consumo y nivel al salir, en la unidad de su combustible. */
export function vehicleFigures(vehicle: RouteVehicle): string {
  const unit = quantityUnit(vehicle.fuel);
  return `${decimal(vehicle.tankCapacity)} ${unit} · ${decimal(vehicle.consumptionPer100Km)} ${unit}/100 km · sales al ${decimal(vehicle.initialPercent)} %`;
}

function SwapIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className="size-[1.125rem]"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M7 4v16M3 8l4-4 4 4M17 20V4M13 16l4 4 4-4" />
    </svg>
  );
}

function CarIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className="size-[1.125rem] shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M5 17H3v-5l2-5h14l2 5v5h-2" />
      <path d="M3 12h18" />
      <circle cx="7.5" cy="17" r="2" />
      <circle cx="16.5" cy="17" r="2" />
    </svg>
  );
}

export function RouteSearchCard({
  cardRef,
  vehicleButtonRef,
  collapsed,
  onExpand,
  origin,
  destination,
  onOriginChange,
  onDestinationChange,
  onSwap,
  onRequestLocation,
  locating,
  searchAddress,
  serviceEnabled,
  vehicle,
  vehicleSummary,
  onEditVehicle,
  canSubmit,
  loading,
  hint,
  onSubmit,
  onCancel,
}: {
  cardRef: RefObject<HTMLFormElement | null>;
  /** Botón del vehículo: recibe el foco al cerrar el diálogo. */
  vehicleButtonRef: RefObject<HTMLButtonElement | null>;
  collapsed: boolean;
  onExpand: () => void;
  origin: TripPlace | null;
  destination: TripPlace | null;
  onOriginChange: (place: TripPlace | null) => void;
  onDestinationChange: (place: TripPlace | null) => void;
  onSwap: () => void;
  onRequestLocation: () => void;
  locating: boolean;
  searchAddress: ((text: string) => Promise<AddressSuggestion[]>) | null;
  serviceEnabled: boolean;
  vehicle: RouteVehicle;
  vehicleSummary?: { title: string; figures: string };
  onEditVehicle: () => void;
  canSubmit: boolean;
  loading: boolean;
  /** Qué falta para calcular, o el estado de la ubicación. */
  hint: string;
  onSubmit: () => void;
  onCancel: () => void;
}) {
  // Sugerencias abiertas por campo: la atribución acompaña a cualquier dato de
  // Geoapify a la vista (sugerencias o direcciones elegidas), una sola vez.
  const [openSuggestions, setOpenSuggestions] = useState({
    origin: false,
    destination: false,
  });
  const showsGeoapifyData =
    openSuggestions.origin ||
    openSuggestions.destination ||
    origin?.kind === "address" ||
    destination?.kind === "address";

  if (collapsed && origin && destination) {
    return (
      <form
        ref={cardRef}
        className="route-search route-search-compact glass"
        onSubmit={(event) => event.preventDefault()}
      >
        <button
          id="route-edit-trip"
          type="button"
          className="route-search-collapsed press"
          onClick={onExpand}
          aria-label={`Editar el viaje: de ${placeLabel(origin)} a ${placeLabel(destination)}`}
        >
          <span aria-hidden="true" className="place-dot place-dot-origin" />
          <span className="min-w-0 flex-1 truncate text-left">
            <span className="text-ink font-bold">
              {shortPlaceLabel(origin)}
            </span>
            <span className="text-muted px-1.5">→</span>
            <span className="text-ink font-bold">
              {shortPlaceLabel(destination)}
            </span>
          </span>
          <span className="text-accent shrink-0 text-[0.8125rem] font-extrabold">
            Editar
          </span>
        </button>
        {/* El vehículo sigue a mano con el buscador recogido: cambiarlo se
            recalcula en local, sin nuevas consultas. */}
        <button
          ref={vehicleButtonRef}
          type="button"
          className="route-collapsed-vehicle press"
          onClick={onEditVehicle}
          aria-haspopup="dialog"
          title="Vehículo"
        >
          <CarIcon />
          <span className="sr-only">
            Vehículo: {vehicleSummary?.title ?? FUEL_LABELS[vehicle.fuel]},{" "}
            {vehicleSummary?.figures ?? vehicleFigures(vehicle)}
          </span>
        </button>
      </form>
    );
  }

  return (
    <form
      ref={cardRef}
      className="route-search glass"
      aria-labelledby="route-search-title"
      aria-describedby="route-privacy"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <h2 id="route-search-title" className="sr-only">
        Salida, destino y vehículo
      </h2>
      <div className="route-places">
        <div className="min-w-0 flex-1">
          <PlaceField
            label="Salida"
            marker="origin"
            value={origin}
            onChange={onOriginChange}
            search={searchAddress}
            disabled={!serviceEnabled}
            onSuggestionsVisibleChange={(visible) =>
              setOpenSuggestions((current) => ({ ...current, origin: visible }))
            }
            action={
              <button
                type="button"
                className="place-icon-button press"
                onClick={onRequestLocation}
                disabled={!serviceEnabled || locating}
                aria-label="Usar mi ubicación como salida"
                title="Usar mi ubicación"
              >
                <LocateIcon className="size-[1.125rem]" />
              </button>
            }
          />
          <div className="route-places-divider" aria-hidden="true" />
          <PlaceField
            label="Destino"
            marker="destination"
            value={destination}
            onChange={onDestinationChange}
            search={searchAddress}
            disabled={!serviceEnabled}
            onSuggestionsVisibleChange={(visible) =>
              setOpenSuggestions((current) => ({
                ...current,
                destination: visible,
              }))
            }
          />
        </div>
        <button
          type="button"
          className="route-swap press"
          onClick={onSwap}
          disabled={!origin && !destination}
          aria-label="Intercambiar salida y destino"
          title="Intercambiar salida y destino"
        >
          <SwapIcon />
        </button>
      </div>

      <div className="route-search-actions">
        <button
          ref={vehicleButtonRef}
          type="button"
          className="route-vehicle press"
          onClick={onEditVehicle}
          aria-haspopup="dialog"
        >
          <CarIcon />
          <span className="min-w-0 flex-1">
            <span className="sr-only">Vehículo: </span>
            <span className="text-ink block truncate text-[0.8125rem] leading-4 font-bold">
              {vehicleSummary?.title ?? FUEL_LABELS[vehicle.fuel]}
            </span>
            <span className="text-muted num block truncate text-[0.6875rem] leading-4 font-semibold">
              {vehicleSummary?.figures ?? vehicleFigures(vehicle)}
            </span>
          </span>
        </button>
        {/* «Calcular» no se transforma en «Cancelar» ni se mueve: en su sitio,
            un doble clic cancelaría el cálculo recién pedido (ya cobrado) y,
            si React reutilizara el elemento, el clic volvería a enviar el
            formulario. «Cancelar» aparece a su izquierda; «Calcular» sigue en
            el borde derecho, con ancho fijo, enfocable (aria-disabled) y un
            segundo envío no hace nada. */}
        {loading ? (
          <button type="button" className="btn btn-soft" onClick={onCancel}>
            <span className="optical">Cancelar</span>
          </button>
        ) : null}
        <button
          id="route-submit"
          type="submit"
          className="btn btn-primary w-[7.75rem] shrink-0 px-2"
          disabled={!canSubmit && !loading}
          aria-disabled={loading || undefined}
          aria-describedby="route-search-hint"
        >
          <span className="optical">
            {loading ? "Calculando…" : "Calcular"}
          </span>
        </button>
      </div>

      <p
        id="route-search-hint"
        className="text-muted min-h-4 px-1 text-[0.75rem] leading-4"
        role="status"
        aria-live="polite"
      >
        {hint}
      </p>
      <p
        id="route-privacy"
        className="text-muted px-1 text-[0.6875rem] leading-[0.95rem]"
      >
        Al calcular, la salida (redondeada a unos 11 m), el destino y hasta{" "}
        {ROUTING_API_LIMITS.maxLocations} instalaciones se envían a FuelShift y
        a Geoapify; al confirmar un itinerario, sus paradas; al buscar, el texto
        de la dirección.{" "}
        <a
          className="text-ink-2 font-semibold underline underline-offset-[3px]"
          href="/privacidad/"
        >
          Privacidad
        </a>
      </p>
      {showsGeoapifyData ? (
        <GeoapifyAttribution className="text-muted px-1 text-[0.6875rem] leading-4" />
      ) : null}
    </form>
  );
}
