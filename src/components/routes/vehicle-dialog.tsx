import { useEffect, useId, useRef, useState, type ReactNode } from "react";

import { CloseIcon } from "@/components/map/icons";
import { quantityUnit, type RefuelFuel } from "@/domain/refuel/economics";
import { formatQuantity } from "@/domain/routes/energy";
import {
  findInvalidVehicleFields,
  ROUTE_FUELS,
  ROUTE_VEHICLE_LIMITS,
  SMALL_STOP_THRESHOLD,
  type RouteVehicle,
  type RouteVehicleField,
} from "@/domain/routes/vehicle";
import { FUEL_LABELS } from "@/domain/stations";
import { formatCount } from "@/lib/format";

// Configuración del vehículo en un diálogo nativo: no satura el mapa, atrapa
// el foco, se cierra con Escape y devuelve el foco al botón que lo abrió. El
// padre lo monta de nuevo en cada apertura (`key`), así el borrador parte
// siempre de los valores vigentes. Cambiar depósito, consumo, reserva o
// combustible al salir recalcula el plan en local; cambiar el combustible
// pide volver a calcular.

/** Admite coma o punto decimal; vacío o ilegible da NaN. */
function parseDecimal(value: string): number {
  const trimmed = value.trim().replace(",", ".");
  return trimmed === "" ? Number.NaN : Number(trimmed);
}

const formatInput = (value: number) => String(value).replace(".", ",");

const LEVELS: readonly [number, string][] = [
  [25, "¼"],
  [50, "½"],
  [75, "¾"],
  [100, "Lleno"],
];

export function VehicleDialog({
  open,
  vehicle,
  onSave,
  onClose,
  energySelector,
}: {
  open: boolean;
  vehicle: RouteVehicle;
  onSave: (vehicle: RouteVehicle) => void;
  onClose: () => void;
  energySelector?: ReactNode;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [fuel, setFuel] = useState<RefuelFuel>(vehicle.fuel);
  const [fields, setFields] = useState<Record<RouteVehicleField, string>>({
    tankCapacity: formatInput(vehicle.tankCapacity),
    consumptionPer100Km: formatInput(vehicle.consumptionPer100Km),
    reserve: formatInput(vehicle.reserve),
    initialPercent: formatInput(vehicle.initialPercent),
  });
  const [avoidSmallStops, setAvoidSmallStops] = useState(
    vehicle.avoidSmallStops,
  );
  const [submitted, setSubmitted] = useState(false);
  const pressedBackdrop = useRef(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      // El foco va al primer campo, no al botón de cerrar.
      dialog.querySelector<HTMLSelectElement>("select")?.focus();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  const draft: RouteVehicle = {
    fuel,
    tankCapacity: parseDecimal(fields.tankCapacity),
    consumptionPer100Km: parseDecimal(fields.consumptionPer100Km),
    reserve: parseDecimal(fields.reserve),
    initialPercent: parseDecimal(fields.initialPercent),
    avoidSmallStops,
  };
  const invalid = findInvalidVehicleFields(draft);
  const unit = quantityUnit(fuel);
  const setField = (field: RouteVehicleField, value: string) =>
    setFields((current) => ({ ...current, [field]: value }));

  const numberField = (
    field: RouteVehicleField,
    label: string,
    suffix: string,
    hint: string,
  ) => {
    const fieldInvalid = submitted && invalid.includes(field);
    return (
      <div key={field}>
        <label
          htmlFor={`${titleId}-${field}`}
          className="text-ink-2 mb-1.5 block text-[0.8125rem] font-bold"
        >
          {label} <span className="text-muted font-medium">({suffix})</span>
        </label>
        <input
          id={`${titleId}-${field}`}
          type="text"
          inputMode="decimal"
          value={fields[field]}
          onChange={(event) => setField(field, event.target.value)}
          aria-invalid={fieldInvalid}
          aria-describedby={`${titleId}-${field}-hint`}
          className={`control num ${fieldInvalid ? "border-dear" : ""}`}
        />
        <p
          id={`${titleId}-${field}-hint`}
          className={`mt-1 text-[0.75rem] leading-4 ${fieldInvalid ? "font-bold text-rose-800" : "text-muted"}`}
        >
          {hint}
        </p>
      </div>
    );
  };

  const range = (field: RouteVehicleField) =>
    `Entre ${formatCount(ROUTE_VEHICLE_LIMITS[field].min)} y ${formatCount(ROUTE_VEHICLE_LIMITS[field].max)}`;
  const initialAmount =
    Number.isFinite(draft.tankCapacity) && Number.isFinite(draft.initialPercent)
      ? (draft.tankCapacity * draft.initialPercent) / 100
      : null;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      className="vehicle-dialog"
      onClose={onClose}
      onPointerDown={(event) => {
        pressedBackdrop.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        // Pulsar fuera de la tarjeta (sobre el fondo) cierra sin guardar; un
        // arrastre que empieza dentro y termina fuera, no.
        if (event.target === event.currentTarget && pressedBackdrop.current) {
          onClose();
        }
      }}
    >
      <form
        method="dialog"
        className="flex flex-col gap-5 p-5 sm:p-6"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          setSubmitted(true);
          if (invalid.length > 0) return;
          onSave(draft);
        }}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2
              id={titleId}
              className="text-ink text-[1.1875rem] leading-tight font-extrabold tracking-[-0.02em]"
            >
              Tu vehículo
            </h2>
            <p className="text-muted mt-1 text-[0.8125rem] leading-5">
              Para decidir dónde y cuánto repostar. Se guarda solo en este
              navegador.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="press text-muted hover-fine:bg-[rgb(15_29_46/6%)] hover-fine:text-ink -mt-1 -mr-2 grid size-11 shrink-0 place-items-center rounded-xl"
            aria-label="Cerrar sin guardar"
          >
            <CloseIcon className="size-[1.125rem]" />
          </button>
        </div>

        {energySelector}
        <div>
          <label
            htmlFor={`${titleId}-fuel`}
            className="text-ink-2 mb-1.5 block text-[0.8125rem] font-bold"
          >
            Combustible
          </label>
          <select
            id={`${titleId}-fuel`}
            className="control"
            value={fuel}
            onChange={(event) => setFuel(event.target.value as RefuelFuel)}
          >
            {ROUTE_FUELS.map((code) => (
              <option key={code} value={code}>
                {FUEL_LABELS[code]}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 gap-3">
          {numberField("tankCapacity", "Depósito", unit, range("tankCapacity"))}
          {numberField(
            "consumptionPer100Km",
            "Consumo medio",
            `${unit}/100 km`,
            range("consumptionPer100Km"),
          )}
          {numberField(
            "reserve",
            "Reserva mínima",
            unit,
            "Nunca por debajo, ni al llegar",
          )}
          {numberField(
            "initialPercent",
            "Al salir",
            "% del depósito",
            initialAmount !== null && !invalid.includes("initialPercent")
              ? `Unos ${formatQuantity(initialAmount, unit)}`
              : range("initialPercent"),
          )}
        </div>

        <fieldset className="-mt-2 flex flex-wrap gap-2">
          <legend className="sr-only">Nivel al salir</legend>
          {LEVELS.map(([percent, label]) => (
            <button
              key={percent}
              type="button"
              className="trip-level-chip press"
              aria-pressed={draft.initialPercent === percent}
              onClick={() => setField("initialPercent", String(percent))}
            >
              <span className="sr-only">Depósito al </span>
              {label}
            </button>
          ))}
        </fieldset>

        <label className="flex items-start gap-3 text-[0.8125rem] leading-5">
          <input
            type="checkbox"
            className="trip-checkbox mt-0.5"
            checked={avoidSmallStops}
            onChange={(event) => setAvoidSmallStops(event.target.checked)}
          />
          <span>
            <strong className="text-ink-2 block font-bold">
              Avisar de repostajes de menos de{" "}
              {formatQuantity(SMALL_STOP_THRESHOLD, unit)}
            </strong>
            <span className="text-muted">
              Es solo un aviso con este umbral fijo: señala esas paradas y, si
              existe, propone una alternativa con menos, con lo que cuesta de
              más. No cambia el cálculo ni oculta la más económica.
            </span>
          </span>
        </label>

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" className="btn btn-soft" onClick={onClose}>
            <span className="optical">Cancelar</span>
          </button>
          <button type="submit" className="btn btn-primary">
            <span className="optical">Guardar vehículo</span>
          </button>
        </div>
      </form>
    </dialog>
  );
}
