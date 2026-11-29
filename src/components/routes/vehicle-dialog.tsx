import { useEffect, useId, useRef, useState } from "react";

import { CloseIcon } from "@/components/map/icons";
import {
  findInvalidRefuelInputs,
  quantityUnit,
  REFUEL_INPUT_LIMITS,
  type RefuelFuel,
} from "@/domain/refuel/economics";
import { ROUTE_FUELS, type RouteVehicle } from "@/domain/routes/vehicle";
import { FUEL_LABELS } from "@/domain/stations";
import { formatCount } from "@/lib/format";

// Configuración del vehículo en un diálogo nativo: no satura el mapa, atrapa
// el foco, se cierra con Escape y devuelve el foco al botón que lo abrió.
// Solo pide los datos que usa el cálculo actual de una parada. El padre lo
// monta de nuevo en cada apertura (`key`), así el borrador parte siempre de
// los valores vigentes.

/** Admite coma o punto decimal; vacío o ilegible da NaN. */
function parseDecimal(value: string): number {
  const trimmed = value.trim().replace(",", ".");
  return trimmed === "" ? Number.NaN : Number(trimmed);
}

const formatInput = (value: number) => String(value).replace(".", ",");

export function VehicleDialog({
  open,
  vehicle,
  onSave,
  onClose,
}: {
  open: boolean;
  vehicle: RouteVehicle;
  onSave: (vehicle: RouteVehicle) => void;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [fuel, setFuel] = useState<RefuelFuel>(vehicle.fuel);
  const [quantity, setQuantity] = useState(formatInput(vehicle.quantity));
  const [consumption, setConsumption] = useState(
    formatInput(vehicle.consumptionPer100Km),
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
    quantity: parseDecimal(quantity),
    consumptionPer100Km: parseDecimal(consumption),
  };
  const invalid = findInvalidRefuelInputs(draft);
  const unit = quantityUnit(fuel);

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
              Se usa para calcular el coste del desvío y del repostaje. Se
              guarda solo en este navegador.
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
          {(
            [
              ["quantity", "A repostar", unit, quantity, setQuantity],
              [
                "consumptionPer100Km",
                "Consumo medio",
                `${unit}/100 km`,
                consumption,
                setConsumption,
              ],
            ] as const
          ).map(([field, label, suffix, value, setValue]) => {
            const fieldInvalid = submitted && invalid.includes(field);
            const { min, max } = REFUEL_INPUT_LIMITS[field];
            return (
              <div key={field}>
                <label
                  htmlFor={`${titleId}-${field}`}
                  className="text-ink-2 mb-1.5 block text-[0.8125rem] font-bold"
                >
                  {label}{" "}
                  <span className="text-muted font-medium">({suffix})</span>
                </label>
                <input
                  id={`${titleId}-${field}`}
                  type="text"
                  inputMode="decimal"
                  value={value}
                  onChange={(event) => setValue(event.target.value)}
                  aria-invalid={fieldInvalid}
                  aria-describedby={`${titleId}-${field}-hint`}
                  className={`control num ${fieldInvalid ? "border-dear" : ""}`}
                />
                <p
                  id={`${titleId}-${field}-hint`}
                  className={`mt-1 text-[0.75rem] leading-4 ${fieldInvalid ? "font-bold text-rose-800" : "text-muted"}`}
                >
                  Entre {formatCount(min)} y {formatCount(max)}
                </p>
              </div>
            );
          })}
        </div>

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
