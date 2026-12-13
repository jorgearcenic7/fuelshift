import { useId, useRef, useState, type ReactNode } from "react";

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

// Formulario del perfil de combustión dentro del diálogo de perfiles. Solo
// recoge características del vehículo: el combustible al salir es una
// condición del viaje, se recuerda en el perfil y se cambia en el buscador.

/** Admite coma o punto decimal; vacío o ilegible da NaN. */
function parseDecimal(value: string): number {
  const trimmed = value.trim().replace(",", ".");
  return trimmed === "" ? Number.NaN : Number(trimmed);
}

const formatInput = (value: number) => String(value).replace(".", ",");

type EditableField = Exclude<RouteVehicleField, "initialPercent">;

export function CombustionVehicleForm({
  vehicle,
  header,
  footer,
  onAttempt,
  onSave,
}: {
  /** Base del borrador; conserva su nivel al salir. */
  vehicle: RouteVehicle;
  /** Nombre y tipo del perfil, al principio del formulario. */
  header: ReactNode;
  footer: ReactNode;
  /** Valida lo que no es del vehículo (el nombre); false si hay que corregirlo. */
  onAttempt: () => boolean;
  onSave: (vehicle: RouteVehicle) => void;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const fieldId = useId();
  const [fuel, setFuel] = useState<RefuelFuel>(vehicle.fuel);
  const [fields, setFields] = useState<Record<EditableField, string>>({
    tankCapacity: formatInput(vehicle.tankCapacity),
    consumptionPer100Km: formatInput(vehicle.consumptionPer100Km),
    reserve: formatInput(vehicle.reserve),
  });
  const [avoidSmallStops, setAvoidSmallStops] = useState(
    vehicle.avoidSmallStops,
  );
  const [submitted, setSubmitted] = useState(false);

  const draft: RouteVehicle = {
    fuel,
    tankCapacity: parseDecimal(fields.tankCapacity),
    consumptionPer100Km: parseDecimal(fields.consumptionPer100Km),
    reserve: parseDecimal(fields.reserve),
    initialPercent: vehicle.initialPercent,
    avoidSmallStops,
  };
  const invalid = findInvalidVehicleFields(draft);
  const unit = quantityUnit(fuel);
  const setField = (field: EditableField, value: string) =>
    setFields((current) => ({ ...current, [field]: value }));

  const numberField = (
    field: EditableField,
    label: string,
    suffix: string,
    hint: string,
  ) => {
    const fieldInvalid = submitted && invalid.includes(field);
    return (
      <div key={field}>
        <label
          htmlFor={`${fieldId}-${field}`}
          className="text-ink-2 mb-1.5 block text-[0.8125rem] font-bold"
        >
          {label} <span className="text-muted font-medium">({suffix})</span>
        </label>
        <input
          id={`${fieldId}-${field}`}
          type="text"
          inputMode="decimal"
          value={fields[field]}
          onChange={(event) => setField(field, event.target.value)}
          aria-invalid={fieldInvalid}
          aria-describedby={`${fieldId}-${field}-hint`}
          className={`control num ${fieldInvalid ? "border-dear" : ""}`}
        />
        <p
          id={`${fieldId}-${field}-hint`}
          className={`mt-1 text-[0.75rem] leading-4 ${fieldInvalid ? "font-bold text-rose-800" : "text-muted"}`}
        >
          {hint}
        </p>
      </div>
    );
  };

  const range = (field: EditableField) =>
    `Entre ${formatCount(ROUTE_VEHICLE_LIMITS[field].min)} y ${formatCount(ROUTE_VEHICLE_LIMITS[field].max)}`;
  const initialAmount = Number.isFinite(draft.tankCapacity)
    ? (draft.tankCapacity * vehicle.initialPercent) / 100
    : null;

  return (
    <form
      ref={formRef}
      className="flex flex-col gap-5"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        setSubmitted(true);
        if (!onAttempt()) return;
        if (invalid.length > 0) {
          requestAnimationFrame(() =>
            formRef.current
              ?.querySelector<HTMLElement>('[aria-invalid="true"]')
              ?.focus(),
          );
          return;
        }
        onSave(draft);
      }}
    >
      {header}
      <fieldset className="min-w-0">
        <legend className="text-ink mb-3 text-[0.9375rem] font-extrabold">
          Vehículo
        </legend>
        <div className="flex flex-col gap-4">
          <div>
            <label
              htmlFor={`${fieldId}-fuel`}
              className="text-ink-2 mb-1.5 block text-[0.8125rem] font-bold"
            >
              Combustible
            </label>
            <select
              id={`${fieldId}-fuel`}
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
            {numberField(
              "tankCapacity",
              "Depósito",
              unit,
              range("tankCapacity"),
            )}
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
          </div>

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
        </div>
      </fieldset>

      <p className="text-muted text-[0.8125rem] leading-5">
        Al salir: {formatCount(vehicle.initialPercent)} % del depósito
        {initialAmount !== null && !invalid.includes("tankCapacity")
          ? ` (unos ${formatQuantity(initialAmount, unit)})`
          : ""}
        . Es una condición del viaje: se cambia en el buscador.
      </p>
      {footer}
    </form>
  );
}
