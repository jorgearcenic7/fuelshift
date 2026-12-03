import type { ReactNode } from "react";

import { AlertIcon, ClockIcon, RouteIcon } from "@/components/map/icons";
import { GeoapifyAttribution } from "@/components/refuel/geoapify-attribution";
import { formatQuantity, type EnergyVocabulary } from "@/domain/routes/energy";
import {
  canValidate,
  describeSaving,
  describeSmallStopAdvice,
  googleMapsDirectionsUrl,
  remainingValidations,
  STATUS_COPY,
  STRATEGY_LABELS,
  STRATEGY_ORDER,
  alternativeForStrategy,
  wazeUrl,
  type DisplayStatus,
  type SmallStopAdvice,
  type TripNotice,
  type TripSelection,
  type ValidationAttempt,
} from "@/domain/routes/trip-view";
import type { Station } from "@/domain/stations";
import type { AlternativeView, TripPlan } from "@/domain/trip-plan/planner";
import type { StrategyId } from "@/domain/trip-plan/strategies";
import {
  formatCount,
  formatDuration,
  formatEuros,
  formatKilometres,
  formatPrice,
  formatRetrievedAt,
  formatSignedEuros,
} from "@/lib/format";

import { EnergyLevelChart } from "./energy-level-chart";

// Contenido del panel del viaje con el planificador de varias paradas,
// compartido por el panel flotante de escritorio y la hoja inferior de móvil.
// Separa siempre lo que procede del proveedor (rutas), de MITECO (precios) y
// del cálculo de FuelShift, y no presenta una estimación como confirmada.

const NOTICE_TONES: Record<TripNotice["tone"], string> = {
  info: "bg-mist text-ink-2",
  warning: "bg-amber-50 text-amber-950",
  error: "bg-rose-50 text-rose-900",
};

export function TripNoticeBox({
  notice,
  role = notice.tone === "error" ? "alert" : "status",
  action,
}: {
  notice: TripNotice;
  role?: "alert" | "status";
  action?: ReactNode;
}) {
  return (
    <div
      role={role}
      className={`flex gap-2.5 rounded-xl px-3.5 pt-3 pb-2.5 text-[0.875rem] leading-5 ${NOTICE_TONES[notice.tone]}`}
    >
      <AlertIcon className="mt-px size-4 shrink-0" />
      <div className="min-w-0 flex-1">
        <p>
          <strong className="block font-extrabold">{notice.title}</strong>
          {notice.message}
        </p>
        {action ? <div className="mt-2">{action}</div> : null}
      </div>
    </div>
  );
}

export function StatusChip({ status }: { status: DisplayStatus }) {
  return (
    <span className="trip-status num" data-status={status}>
      {status === "confirmed" ? (
        <svg
          viewBox="0 0 24 24"
          aria-hidden="true"
          className="size-3.5"
          fill="none"
          stroke="currentColor"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="m5 12.5 4.5 4.5L19 7.5" />
        </svg>
      ) : null}
      {STATUS_COPY[status].label}
    </span>
  );
}

export function TripLoadingHeadline() {
  return (
    <div className="flex items-center gap-3" aria-hidden="true">
      <span className="border-accent size-5 shrink-0 animate-spin rounded-full border-[2.5px] border-t-transparent" />
      <div>
        <p className="text-ink text-[1rem] font-extrabold">
          Calculando el viaje…
        </p>
        <p className="text-muted text-[0.8125rem]">
          Ruta por carretera y gasolineras del recorrido.
        </p>
      </div>
    </div>
  );
}

export function TripLoadingList() {
  return (
    <div aria-hidden="true" className="flex flex-col gap-3">
      <div className="grid grid-cols-3 gap-2">
        {Array.from({ length: 3 }, (_, index) => (
          <div key={index} className="bg-mist h-16 animate-pulse rounded-xl" />
        ))}
      </div>
      {Array.from({ length: 3 }, (_, index) => (
        <div key={index} className="flex animate-pulse items-center gap-3">
          <div className="bg-mist size-7 rounded-full" />
          <div className="flex-1 space-y-2">
            <div className="bg-mist h-3 w-2/5 rounded" />
            <div className="bg-mist h-2.5 w-3/5 rounded" />
          </div>
        </div>
      ))}
    </div>
  );
}

function SavingValue({
  alternative,
  className = "",
}: {
  alternative: AlternativeView<Station>;
  className?: string;
}) {
  const saving = describeSaving(alternative.saving);
  if (saving.value === null) {
    return <span className={`text-muted ${className}`}>{saving.label}</span>;
  }
  const euros =
    alternative.saving.kind === "comparable" ? alternative.saving.euros : 0;
  return (
    <span
      className={`num font-extrabold ${saving.tone === "positive" ? "text-positive-strong" : "text-rose-800"} ${className}`}
      data-saving-estimated={saving.estimated}
    >
      {saving.tone === "positive"
        ? saving.estimated
          ? `Ahorro estimado ${formatEuros(euros)}`
          : `Ahorras ${formatEuros(euros)}`
        : `${formatEuros(-euros)} más${saving.estimated ? " (estimado)" : ""}`}
    </span>
  );
}

/** Cabecera: lo esencial de la alternativa mostrada, siempre a la vista. */
export function TripPlanHeadline({
  alternative,
  status,
  vocabulary,
}: {
  alternative: AlternativeView<Station>;
  status: DisplayStatus;
  vocabulary: EnergyVocabulary;
}) {
  const { itinerary } = alternative;
  const stops = itinerary.stops.length;
  return (
    <div className="min-w-0" data-trip-headline>
      <p className="num flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="text-ink text-[1.375rem] leading-none font-extrabold tracking-[-0.02em]">
          {formatDuration(itinerary.totalSeconds)}
        </span>
        <span className="text-ink-2 text-[0.9375rem] font-bold">
          {formatKilometres(itinerary.distanceMeters)}
        </span>
        <StatusChip status={status} />
      </p>
      <p className="text-ink-2 mt-1.5 flex flex-wrap items-baseline gap-x-2 text-[0.875rem] leading-5">
        <span className="font-bold">
          {stops === 0
            ? `Sin ${vocabulary.stopNamePlural}`
            : `${formatCount(stops)} ${stops === 1 ? vocabulary.stopName : vocabulary.stopNamePlural}`}
        </span>
        {stops > 0 ? (
          <>
            <span aria-hidden="true" className="text-muted">
              ·
            </span>
            <span className="num font-bold">
              {formatEuros(itinerary.outlay)}
            </span>
            <span aria-hidden="true" className="text-muted">
              ·
            </span>
            <SavingValue alternative={alternative} />
          </>
        ) : (
          <span className="text-muted">
            Llegas con {formatQuantity(itinerary.arrivalFuel, vocabulary.unit)}
          </span>
        )}
      </p>
    </div>
  );
}

function StrategyPicker({
  plan,
  selection,
  selected,
  onSelect,
}: {
  plan: TripPlan<Station>;
  selection: TripSelection;
  selected: AlternativeView<Station>;
  onSelect: (strategy: StrategyId) => void;
}) {
  return (
    <fieldset className="trip-strategies">
      <legend className="sr-only">Estrategia de repostaje</legend>
      {STRATEGY_ORDER.map((strategy) => {
        const alternative = alternativeForStrategy(plan, strategy);
        if (!alternative) return null;
        const checked =
          selection.kind === "strategy"
            ? selection.strategy === strategy
            : false;
        const same = alternative.itinerary.key === selected.itinerary.key;
        return (
          <label
            key={strategy}
            className="trip-strategy press"
            data-checked={checked}
            data-same={!checked && same}
          >
            <input
              type="radio"
              name="trip-strategy"
              className="sr-only"
              checked={checked}
              onChange={() => onSelect(strategy)}
            />
            <span className="text-ink-2 block text-[0.75rem] leading-4 font-extrabold">
              {STRATEGY_LABELS[strategy]}
            </span>
            <span className="num text-ink block text-[0.9375rem] leading-5 font-extrabold">
              {formatDuration(alternative.itinerary.totalSeconds)}
            </span>
            <span className="num text-muted block text-[0.75rem] leading-4 font-semibold">
              {alternative.itinerary.stops.length === 0
                ? "sin paradas"
                : formatEuros(alternative.itinerary.outlay)}
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}

const EXTRA_MAX_MINUTES = 60;

function ExtraTimeSlider({
  minutes,
  onChange,
}: {
  minutes: number;
  onChange: (minutes: number) => void;
}) {
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline justify-between gap-3">
        <label
          htmlFor="trip-extra-time"
          className="text-ink-2 text-[0.8125rem] font-bold"
        >
          Tiempo extra que aceptas por ahorrar
        </label>
        <output
          htmlFor="trip-extra-time"
          className="num text-ink text-[0.875rem] font-extrabold"
        >
          {minutes === 0 ? "ninguno" : `hasta ${minutes} min`}
        </output>
      </div>
      <input
        id="trip-extra-time"
        type="range"
        min={0}
        max={EXTRA_MAX_MINUTES}
        step={5}
        value={minutes}
        onChange={(event) => onChange(Number(event.target.value))}
        aria-describedby="trip-extra-time-hint"
        aria-valuetext={
          minutes === 0 ? "Ningún tiempo extra" : `${minutes} minutos`
        }
        className="trip-range"
      />
      <p
        id="trip-extra-time-hint"
        className="text-muted text-[0.75rem] leading-4"
      >
        La equilibrada busca el menor gasto sin tardar más que eso sobre la más
        rápida. Se recalcula al momento, sin nuevas consultas.
      </p>
    </div>
  );
}

function ItineraryTimeline({
  alternative,
  originName,
  destinationName,
  vocabulary,
  smallPositions,
  focusedStationId,
  onFocusStop,
}: {
  alternative: AlternativeView<Station>;
  originName: string;
  destinationName: string;
  vocabulary: EnergyVocabulary;
  smallPositions: readonly number[];
  focusedStationId: string | null;
  onFocusStop: (stationId: string) => void;
}) {
  const { itinerary } = alternative;
  const unit = vocabulary.unit;
  const priceUnit = `€/${unit}`;
  return (
    <section
      aria-labelledby="trip-itinerary-title"
      className="flex flex-col gap-2"
    >
      <h3
        id="trip-itinerary-title"
        className="text-ink text-[0.9375rem] font-extrabold tracking-[-0.01em]"
      >
        Itinerario
      </h3>
      <ol className="trip-timeline">
        <li className="trip-timeline-item" data-kind="origin">
          <span
            aria-hidden="true"
            className="trip-timeline-dot place-dot place-dot-origin"
          />
          <div className="min-w-0">
            <p className="text-ink truncate text-[0.875rem] font-bold">
              Salida · {originName}
            </p>
            <p className="text-muted num text-[0.75rem] leading-4">
              Sales con {formatQuantity(itinerary.initialFuel, unit)}
            </p>
          </div>
        </li>
        {itinerary.stops.map((stop) => {
          const small = smallPositions.includes(stop.position);
          const focused = focusedStationId === stop.stationId;
          return (
            <li
              key={stop.stationId}
              className="trip-timeline-item"
              data-kind="stop"
              data-trip-stop={stop.stationId}
            >
              <span
                aria-hidden="true"
                className="trip-timeline-dot trip-stop-badge num"
                data-small={small}
              >
                {stop.position}
              </span>
              <button
                type="button"
                className="trip-stop-card press"
                aria-pressed={focused}
                onClick={() => onFocusStop(stop.stationId)}
              >
                <span className="flex items-baseline justify-between gap-3">
                  <span className="text-ink min-w-0 truncate text-[0.875rem] font-extrabold">
                    <span className="sr-only">Parada {stop.position}: </span>
                    {stop.name ?? "Sin rótulo"}
                  </span>
                  <span className="num text-ink shrink-0 text-[0.9375rem] font-extrabold">
                    {formatEuros(stop.cost)}
                  </span>
                </span>
                <span
                  className="text-muted block truncate text-[0.75rem] leading-4"
                  title={stop.address}
                >
                  {stop.station.municipality}, {stop.address}
                </span>
                <span className="num text-ink-2 mt-1.5 block text-[0.8125rem] leading-[1.15rem]">
                  <strong className="font-extrabold">
                    {formatQuantity(stop.purchase, unit)}
                  </strong>{" "}
                  a {formatPrice(stop.pricePerUnit)} {priceUnit}
                  <span className="text-muted">
                    , de {formatQuantity(stop.arrivalFuel, unit)} a{" "}
                    {formatQuantity(stop.departureFuel, unit)}
                  </span>
                </span>
                <span className="trip-stop-meta num">
                  <span>
                    km{" "}
                    {formatCount(
                      Math.round(stop.cumulativeDistanceMeters / 1000),
                    )}
                  </span>
                  {stop.detour ? (
                    <span>
                      +{formatDuration(stop.detour.durationSeconds)} de desvío
                    </span>
                  ) : null}
                  <span>{formatDuration(stop.refuelSeconds)} parado</span>
                  {small ? (
                    <span data-tone="warning">
                      {vocabulary.stopName} pequeño
                    </span>
                  ) : null}
                </span>
              </button>
            </li>
          );
        })}
        <li className="trip-timeline-item" data-kind="destination">
          <span
            aria-hidden="true"
            className="trip-timeline-dot place-dot place-dot-destination"
          />
          <div className="min-w-0">
            <p className="text-ink truncate text-[0.875rem] font-bold">
              Llegada · {destinationName}
            </p>
            <p className="text-muted num text-[0.75rem] leading-4">
              Llegas con {formatQuantity(itinerary.arrivalFuel, unit)} ·
              autonomía {formatKilometres(itinerary.arrivalRangeMeters)} por
              encima de la reserva
            </p>
          </div>
        </li>
      </ol>
    </section>
  );
}

function Metric({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-muted text-[0.6875rem] leading-4 font-bold">
        {label}
      </dt>
      <dd className="num text-ink optical text-[0.9375rem] leading-5 font-extrabold whitespace-nowrap">
        {value}
      </dd>
      {hint ? (
        <dd className="text-muted text-[0.6875rem] leading-4">{hint}</dd>
      ) : null}
    </div>
  );
}

function TripTotals({
  plan,
  alternative,
}: {
  plan: TripPlan<Station>;
  alternative: AlternativeView<Station>;
}) {
  const { itinerary } = alternative;
  const saving = describeSaving(alternative.saving);
  return (
    <dl className="bg-mist/70 grid grid-cols-2 gap-x-4 gap-y-3 rounded-2xl px-4 py-3 sm:grid-cols-4">
      <Metric
        label="Conducción"
        value={formatDuration(itinerary.drivingSeconds)}
        hint={`directa ${formatDuration(plan.route.leg.durationSeconds)}`}
      />
      <Metric
        label="Desvíos"
        value={`+${formatDuration(itinerary.extraDrivingSeconds)}`}
        hint={`+${formatKilometres(itinerary.extraDistanceMeters)}`}
      />
      <Metric
        label="Paradas"
        value={formatDuration(itinerary.refuelSeconds)}
        hint={`${formatCount(itinerary.stops.length)} × ${formatDuration(itinerary.stops[0]?.refuelSeconds ?? 0)}`}
      />
      <Metric
        label="Frente a la referencia"
        value={
          saving.value === null
            ? "—"
            : alternative.saving.kind === "comparable"
              ? formatSignedEuros(alternative.saving.euros)
              : "—"
        }
        hint={saving.value === null ? saving.label : saving.label.toLowerCase()}
      />
    </dl>
  );
}

function ValidationBlock({
  plan,
  alternative,
  status,
  attempt,
  validating,
  notice,
  onValidate,
}: {
  plan: TripPlan<Station>;
  alternative: AlternativeView<Station>;
  status: DisplayStatus;
  attempt: ValidationAttempt | null;
  validating: boolean;
  notice: TripNotice | null;
  onValidate: () => void;
}) {
  const remaining = remainingValidations(plan);
  const possible = canValidate(alternative);
  const shownNotice =
    notice ?? (attempt?.phase === "failed" ? attempt.notice : null);
  return (
    <div className="trip-validation" data-status={status}>
      <div className="flex items-start gap-2.5">
        <p className="text-ink-2 min-w-0 flex-1 text-[0.8125rem] leading-[1.15rem]">
          {alternative.itinerary.stops.length === 0
            ? "Ruta directa calculada por el servicio de rutas."
            : STATUS_COPY[status].detail}
        </p>
      </div>
      {possible ? (
        <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <button
            type="button"
            className="btn btn-primary"
            onClick={onValidate}
            disabled={validating || remaining === 0}
            aria-describedby="trip-validation-hint"
          >
            <RouteIcon className="size-4" />
            <span className="optical">
              {status === "validating"
                ? "Confirmando…"
                : "Confirmar con la ruta real"}
            </span>
          </button>
          <p
            id="trip-validation-hint"
            className="text-muted text-[0.75rem] leading-4"
          >
            {remaining === 0
              ? "Has usado las confirmaciones de esta planificación."
              : `Una consulta más. ${remaining === 1 ? "Queda 1 confirmación" : `Quedan ${remaining} confirmaciones`} en esta planificación.`}
          </p>
        </div>
      ) : null}
      {shownNotice ? (
        <div className="mt-2.5">
          <TripNoticeBox notice={shownNotice} role="status" />
        </div>
      ) : null}
    </div>
  );
}

function NavigationLinks({
  plan,
  alternative,
}: {
  plan: TripPlan<Station>;
  alternative: AlternativeView<Station>;
}) {
  const stops = alternative.itinerary.stops.map((stop) => stop.location);
  const { origin, destination } = plan.session;
  return (
    <section
      aria-labelledby="trip-navigation-title"
      className="flex flex-col gap-2"
    >
      <h3
        id="trip-navigation-title"
        className="text-ink text-[0.9375rem] font-extrabold tracking-[-0.01em]"
      >
        Empezar a navegar
      </h3>
      <div className="flex flex-wrap gap-2">
        <a
          className="btn btn-soft"
          href={googleMapsDirectionsUrl(origin, stops, destination)}
          target="_blank"
          rel="noreferrer noopener"
        >
          <span className="optical">Google Maps</span>
          <span className="sr-only"> (se abre en otra pestaña)</span>
        </a>
        <a
          className="btn btn-soft"
          href={wazeUrl(stops[0] ?? destination)}
          target="_blank"
          rel="noreferrer noopener"
        >
          <span className="optical">
            {stops.length > 0 ? "Waze: primera parada" : "Waze"}
          </span>
          <span className="sr-only"> (se abre en otra pestaña)</span>
        </a>
      </div>
      <p className="text-muted text-[0.75rem] leading-4">
        Al pulsar, Google Maps recibe las coordenadas de salida, paradas y
        destino; Waze, solo las de la primera parada o el destino. Cada una
        calcula su propia ruta.
        {stops.length > 3
          ? " En el móvil, Google Maps puede admitir solo tres paradas intermedias."
          : ""}
      </p>
    </section>
  );
}

export interface TripPlanDetailsProps {
  plan: TripPlan<Station>;
  selection: TripSelection;
  selected: AlternativeView<Station>;
  status: DisplayStatus;
  attempt: ValidationAttempt | null;
  validating: boolean;
  validationNotice: TripNotice | null;
  vocabulary: EnergyVocabulary;
  tankCapacity: number;
  extraMinutes: number;
  advice: SmallStopAdvice<Station> | null;
  originName: string;
  destinationName: string;
  focusedStationId: string | null;
  onSelectStrategy: (strategy: StrategyId) => void;
  onSelectAlternative: (key: string) => void;
  onExtraMinutesChange: (minutes: number) => void;
  onValidate: () => void;
  onFocusStop: (stationId: string) => void;
  /** Provincias sin cargar: el plan solo compara las cargadas. */
  coverageNotice?: TripNotice | null;
}

export function TripPlanDetails(props: TripPlanDetailsProps) {
  const { plan, selected, vocabulary, advice } = props;
  const adviceText = advice ? describeSmallStopAdvice(advice) : null;
  const { itinerary } = selected;
  const choices = plan.front.length > 1;
  const pinned = props.selection.kind === "alternative";
  return (
    <div className="flex flex-col gap-4">
      {props.coverageNotice ? (
        <div data-coverage-notice>
          <TripNoticeBox notice={props.coverageNotice} role="status" />
        </div>
      ) : null}
      {choices ? (
        <div className="flex flex-col gap-3">
          <StrategyPicker
            plan={plan}
            selection={props.selection}
            selected={selected}
            onSelect={props.onSelectStrategy}
          />
          {pinned ? (
            <p className="text-muted text-[0.75rem] leading-4" role="status">
              Muestras una alternativa elegida en el mapa o sugerida. Elige una
              estrategia para volver a las recomendadas.
            </p>
          ) : null}
          <ExtraTimeSlider
            minutes={props.extraMinutes}
            onChange={props.onExtraMinutesChange}
          />
        </div>
      ) : null}

      {adviceText ? (
        <div
          className="rounded-xl bg-amber-50 px-3.5 py-3 text-[0.8125rem] leading-[1.15rem] text-amber-950"
          data-small-stop-advice
        >
          <p>
            <strong className="font-extrabold">{adviceText.title}</strong>{" "}
            {adviceText.detail}
          </p>
          {advice?.suggestion && adviceText.action ? (
            <button
              type="button"
              className="link-action press mt-1.5"
              onClick={() =>
                props.onSelectAlternative(
                  advice.suggestion!.alternative.itinerary.key,
                )
              }
            >
              {adviceText.action}
            </button>
          ) : null}
        </div>
      ) : null}

      <ValidationBlock
        plan={plan}
        alternative={selected}
        status={props.status}
        attempt={props.attempt}
        validating={props.validating}
        notice={props.validationNotice}
        onValidate={props.onValidate}
      />

      <ItineraryTimeline
        alternative={selected}
        originName={props.originName}
        destinationName={props.destinationName}
        vocabulary={vocabulary}
        smallPositions={advice?.positions ?? []}
        focusedStationId={props.focusedStationId}
        onFocusStop={props.onFocusStop}
      />

      <EnergyLevelChart
        profile={itinerary.fuelProfile}
        capacity={props.tankCapacity}
        reserve={itinerary.reserve}
        unit={vocabulary.unit}
        storageName={vocabulary.storageName}
        smallStops={advice?.positions ?? []}
      />

      {itinerary.stops.length > 0 ? (
        <TripTotals plan={plan} alternative={selected} />
      ) : null}

      {selected.itinerary.validation !== "infeasible" ? (
        <NavigationLinks plan={plan} alternative={selected} />
      ) : null}

      <div className="text-muted space-y-1 text-[0.75rem] leading-[1.15rem]">
        {itinerary.stops.length > 0 ? (
          <p>
            <strong className="text-ink-2">Ahorro</strong>: frente a parar en
            las gasolineras del itinerario más rápido sin comparar precios,
            comprando lo justo, con el mismo combustible al salir y al llegar.
            Incluye el combustible de los desvíos; no incluye peajes ni el valor
            de tu tiempo. Es estimado mientras el itinerario o la referencia
            usen tramos aproximados, aunque el itinerario esté confirmado.
          </p>
        ) : null}
        {plan.needsRefuel ? (
          <p>
            <strong className="text-ink-2">Ámbito</strong>:{" "}
            {formatCount(plan.scope.candidates)} gasolineras del recorrido
            evaluadas
            {plan.scope.unreachable.length > 0
              ? `; ${formatCount(plan.scope.unreachable.length)} sin ruta por carretera, excluidas`
              : ""}
            . El mejor itinerario lo es entre ellas
            {plan.exhaustive ? "" : " (búsqueda recortada por memoria)"}.
          </p>
        ) : null}
        <p>
          <strong className="text-ink-2">Precios oficiales</strong>: MITECO,
          descarga {formatRetrievedAt(plan.freshness.retrievedAt)}.
          {plan.freshness.stale ? (
            <strong className="text-amber-900"> Tienen más de 48 horas.</strong>
          ) : null}
        </p>
        <p>
          <strong className="text-ink-2">Rutas</strong>: consulta{" "}
          {formatRetrievedAt(plan.route.computedAt)}.{" "}
          <ClockIcon
            className="inline size-3 align-[-1px]"
            aria-hidden="true"
          />{" "}
          {vocabulary.stopName} estimado en{" "}
          {formatDuration(itinerary.stops[0]?.refuelSeconds ?? 300)} por parada.
        </p>
        <GeoapifyAttribution className="" />
      </div>
    </div>
  );
}
