import { Fragment, useState, type RefObject } from "react";

import { LocateIcon } from "@/components/map/icons";
import { GeoapifyAttribution } from "@/components/refuel/geoapify-attribution";
import { ROUTING_API_LIMITS } from "@/domain/refuel/routing-api";
import type { LocalPlace } from "@/domain/routes/place-search";
import {
  placeLabel,
  shortPlaceLabel,
  type TripPlace,
} from "@/domain/routes/places";

import { FillTankToggle } from "./fill-tank-toggle";
import { PlaceField } from "./place-field";
import type { PlaceAutocomplete } from "./use-place-autocomplete";

// Buscador flotante: salida, destino, intercambio, vehículo, nivel al salir y
// cálculo. En móvil crece por pasos para dejar sitio al mapa: una línea en
// reposo, los lugares al tocarla y el resto cuando ya hay viaje. Tras calcular
// vuelve a una línea.

/** Condición del viaje que se edita aquí, fuera del perfil del vehículo. */
export interface DepartureLevel {
  /** «Combustible al salir» o «Batería al salir». */
  label: string;
  /** 0–100. */
  percent: number;
  /** Un eléctrico no sale por debajo de su reserva. */
  min: number;
  max: number;
  /** Durante un cálculo: cambiarlo lo anularía sin aviso. */
  disabled: boolean;
  onChange: (percent: number) => void;
  /**
   * Combustión: se elige como en la aguja del coche y se muestra en litros
   * del depósito de ese vehículo, con su autonomía. `null` en un eléctrico,
   * donde el porcentaje es lo que enseña el propio coche.
   */
  gauge?: {
    capacity: number;
    consumptionPer100Km: number;
    unit: string;
    fillTank: boolean;
    onFillTankChange: (fillTank: boolean) => void;
  } | null;
}

/** Posiciones de la aguja; «Reserva» es una referencia, no la reserva del plan. */
const GAUGE_STOPS = [
  { label: "Reserva", percent: 10 },
  { label: "¼", percent: 25 },
  { label: "½", percent: 50 },
  { label: "¾", percent: 75 },
  { label: "Lleno", percent: 100 },
] as const;

const formatAmount = (value: number) =>
  value.toLocaleString("es-ES", { maximumFractionDigits: 1 });

function DepartureGauge({
  departure,
  compact,
}: {
  departure: DepartureLevel;
  compact: boolean;
}) {
  const [exact, setExact] = useState(false);
  const gauge = departure.gauge!;
  const amount = (departure.percent / 100) * gauge.capacity;
  const range =
    gauge.consumptionPer100Km > 0
      ? Math.round((amount / gauge.consumptionPer100Km) * 100)
      : null;
  return (
    <fieldset className="route-gauge relative" disabled={departure.disabled}>
      {compact && !exact ? (
        <button
          type="button"
          className="text-accent num absolute -top-9 right-1 min-h-11 text-[0.75rem] font-bold"
          onClick={() => setExact(true)}
          aria-label="Poner los litros exactos"
        >
          {amount > 0
            ? `${formatAmount(amount)} ${gauge.unit}, ajustar`
            : "Poner litros"}
        </button>
      ) : null}
      <legend className="text-ink-2 text-[0.75rem] font-bold">
        ¿Cómo está tu depósito?
      </legend>
      <div className="route-gauge-stops">
        {GAUGE_STOPS.map((stop) => (
          <button
            key={stop.label}
            type="button"
            className="press"
            aria-pressed={departure.percent === stop.percent}
            onClick={() => departure.onChange(stop.percent)}
          >
            {stop.label}
          </button>
        ))}
      </div>
      <div className="route-departure" hidden={compact && !exact}>
        <label htmlFor="route-departure-level" className="sr-only">
          {departure.label}
        </label>
        <input
          id="route-departure-level"
          type="range"
          min={departure.min}
          max={departure.max}
          step={1}
          value={departure.percent}
          onChange={(event) => departure.onChange(Number(event.target.value))}
          aria-valuetext={`${formatAmount(amount)} ${gauge.unit} (${departure.percent} %)`}
          className="route-departure-range min-w-0 flex-1"
        />
        <label className="route-gauge-amount num">
          <span className="sr-only">Cantidad exacta en el depósito</span>
          <input
            type="number"
            inputMode="decimal"
            min={0}
            max={gauge.capacity}
            step={0.5}
            value={Math.round(amount * 2) / 2}
            onChange={(event) => {
              const value = Number(event.target.value);
              if (Number.isFinite(value) && gauge.capacity > 0)
                departure.onChange((value / gauge.capacity) * 100);
            }}
          />
          <span aria-hidden="true">{gauge.unit}</span>
        </label>
      </div>
      <p
        className="text-muted num text-[0.75rem] leading-4"
        aria-live="polite"
        hidden={compact && !exact}
      >
        {amount === 0
          ? "Indica cuánto llevas al salir."
          : range !== null
            ? `Unos ${range.toLocaleString("es-ES")} km de autonomía con tu consumo.`
            : null}
      </p>
    </fieldset>
  );
}

/** `datetime-local` con la próxima hora en punto, en la hora del dispositivo. */
function nextHour(): string {
  const date = new Date();
  date.setHours(date.getHours() + 1, 0, 0, 0);
  const local = date.getTime() - date.getTimezoneOffset() * 60_000;
  return new Date(local).toISOString().slice(0, 16);
}

/** Hora de salida: decide qué gasolineras estarán abiertas al llegar. */
function DepartureTime({
  value,
  disabled,
  onChange,
}: {
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <fieldset className="route-when" disabled={disabled}>
      <legend className="sr-only">Hora de salida</legend>
      <span aria-hidden="true" className="text-ink-2 text-[0.75rem] font-bold">
        Sales
      </span>
      <button
        type="button"
        className="press"
        aria-pressed={value === ""}
        onClick={() => onChange("")}
      >
        Ahora
      </button>
      {value === "" ? (
        <button
          type="button"
          className="press"
          aria-pressed={false}
          onClick={() => onChange(nextHour())}
        >
          Otra hora
        </button>
      ) : (
        <input
          type="datetime-local"
          aria-label="Día y hora de salida"
          className="num"
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </fieldset>
  );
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
  compact,
  opened,
  onOpen,
  origin,
  destination,
  onOriginChange,
  onDestinationChange,
  departTime,
  onDepartTimeChange,
  onSwap,
  onRequestLocation,
  locating,
  places,
  autocomplete,
  serviceEnabled,
  vehicleSummary,
  departure,
  onEditVehicle,
  canSubmit,
  loading,
  hint,
  hintIsError,
  onSubmit,
  onCancel,
}: {
  cardRef: RefObject<HTMLFormElement | null>;
  /** Botón del vehículo: recibe el foco al cerrar el diálogo. */
  vehicleButtonRef: RefObject<HTMLButtonElement | null>;
  collapsed: boolean;
  onExpand: () => void;
  /** Móvil: el buscador crece por pasos para no tapar el mapa. */
  compact: boolean;
  opened: boolean;
  onOpen: () => void;
  origin: TripPlace | null;
  destination: TripPlace | null;
  onOriginChange: (place: TripPlace | null) => void;
  onDestinationChange: (place: TripPlace | null) => void;
  /** Vacío es «Ahora»; `null` oculta el campo (eléctrico). */
  departTime: string | null;
  onDepartTimeChange: (value: string) => void;
  onSwap: () => void;
  onRequestLocation: () => void;
  locating: boolean;
  /** Municipios locales; `null` mientras cargan los datos oficiales. */
  places: readonly LocalPlace[] | null;
  autocomplete: PlaceAutocomplete;
  serviceEnabled: boolean;
  /** Nombre del perfil y sus cifras principales. */
  vehicleSummary: { title: string; figures: string };
  /** `null` si el perfil aún no permite elegirlo (eléctrico sin configurar). */
  departure: DepartureLevel | null;
  onEditVehicle: () => void;
  canSubmit: boolean;
  loading: boolean;
  /** Qué falta para calcular, o el estado de la ubicación. */
  hint: string;
  /** Explica por qué no se ha calculado: también se ve en el móvil. */
  hintIsError: boolean;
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
            Vehículo: {vehicleSummary.title}, {vehicleSummary.figures}
            {departure ? `, ${departure.percent} % al salir` : ""}
          </span>
        </button>
      </form>
    );
  }

  // En reposo, una sola línea: el mapa queda a la vista hasta que se toca.
  if (compact && !opened && !origin && !destination) {
    return (
      <form
        ref={cardRef}
        className="route-search route-search-compact glass"
        onSubmit={(event) => event.preventDefault()}
      >
        <button
          type="button"
          className="route-search-collapsed press"
          onClick={onOpen}
        >
          <span
            aria-hidden="true"
            className="place-dot place-dot-destination ml-1"
          />
          <span className="text-ink-2 min-w-0 flex-1 truncate text-left text-[1rem] font-semibold">
            ¿A dónde vas?
          </span>
        </button>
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
            Vehículo: {vehicleSummary.title}, {vehicleSummary.figures}
            {departure ? `, ${departure.percent} % al salir` : ""}
          </span>
        </button>
      </form>
    );
  }
  // El depósito y «Calcular» llegan cuando ya hay viaje que calcular.
  const showsTrip = !compact || loading || Boolean(origin && destination);
  const departureControl = departure?.gauge ? (
    <>
      <DepartureGauge departure={departure} compact={compact} />
      {compact ? null : (
        <FillTankToggle
          checked={departure.gauge.fillTank}
          disabled={departure.disabled}
          onChange={departure.gauge.onFillTankChange}
        />
      )}
    </>
  ) : departure ? (
    <div className="route-departure">
      <label
        htmlFor="route-departure-level"
        className="text-ink-2 shrink-0 text-[0.75rem] font-bold"
      >
        {departure.label}
      </label>
      <input
        id="route-departure-level"
        type="range"
        disabled={departure.disabled}
        min={departure.min}
        max={departure.max}
        step={1}
        value={departure.percent}
        onChange={(event) => departure.onChange(Number(event.target.value))}
        aria-valuetext={`${departure.percent} %`}
        className="route-departure-range min-w-0 flex-1"
      />
      <output
        htmlFor="route-departure-level"
        className="num text-ink w-11 shrink-0 text-right text-[0.8125rem] font-extrabold"
      >
        {departure.percent} %
      </output>
    </div>
  ) : null;

  const departureTime =
    departTime === null ? null : (
      <DepartureTime
        value={departTime}
        disabled={loading}
        onChange={onDepartTimeChange}
      />
    );

  return (
    <form
      ref={cardRef}
      className="route-search glass"
      data-compact={compact}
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
            places={places}
            autocomplete={autocomplete}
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
            places={places}
            autocomplete={autocomplete}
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

      {showsTrip && compact ? (
        <>
          {departureControl}
          {departureTime}
        </>
      ) : null}
      {showsTrip ? (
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
              <span className="text-ink block text-[0.8125rem] leading-4 font-bold wrap-anywhere">
                {vehicleSummary.title}
              </span>
              <span className="text-muted num block text-[0.6875rem] leading-4 font-semibold max-md:truncate">
                {/* Cada cifra con su unidad en una pieza: el salto de línea
                    cae entre cifras, nunca dentro de «L/100 km». */}
                {vehicleSummary.figures.split(" · ").map((part, index) => (
                  <Fragment key={index}>
                    {index > 0 ? " · " : null}
                    <span className="whitespace-nowrap">{part}</span>
                  </Fragment>
                ))}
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
      ) : null}
      {showsTrip && !compact ? (
        <>
          {departureControl}
          {departureTime}
        </>
      ) : null}

      <p
        id="route-search-hint"
        className={`text-muted min-h-4 px-1 text-[0.75rem] leading-4 ${compact && canSubmit && !hintIsError ? "sr-only" : ""}`}
        role="status"
        aria-live="polite"
      >
        {hint}
      </p>
      <details className="text-muted px-1 text-[0.75rem]">
        <summary className="min-h-8 cursor-pointer font-semibold">
          Qué datos se envían
        </summary>
        <p
          id="route-privacy"
          className="text-muted px-1 text-[0.6875rem] leading-[0.95rem]"
        >
          Los municipios se sugieren con los datos ya cargados, sin enviar nada,
          y se sitúan en una de sus gasolineras (punto aproximado). Si lo
          escrito no es un municipio, tras una pausa (o al pulsar Intro o la
          lupa) el texto se envía a FuelShift y a Geoapify para sugerir
          direcciones. Al calcular, la salida (redondeada a unos 11 m), el
          destino y hasta {ROUTING_API_LIMITS.maxLocations} instalaciones; al
          confirmar un itinerario, sus paradas.{" "}
          <a
            className="text-ink-2 font-semibold underline underline-offset-[3px]"
            href="/privacidad/"
          >
            Privacidad
          </a>
        </p>
      </details>
      {showsGeoapifyData ? (
        <GeoapifyAttribution className="text-muted px-1 text-[0.6875rem] leading-4" />
      ) : null}
    </form>
  );
}
