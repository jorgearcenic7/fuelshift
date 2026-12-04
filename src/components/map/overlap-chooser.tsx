import { BoltIcon, CloseIcon, FuelPumpIcon } from "./icons";

// Varias instalaciones en el mismo punto del mapa (misma dirección, o una
// gasolinera con cargadores): ninguna se fusiona con otra; se elige de la lista.

export interface OverlapItem {
  key: string;
  kind: "fuel" | "charging";
  title: string;
  subtitle: string;
}

export function OverlapChooser({
  items,
  onSelect,
  onClose,
}: {
  items: readonly OverlapItem[];
  onSelect: (key: string) => void;
  onClose: () => void;
}) {
  return (
    <div className="flex flex-col gap-3 px-5 pt-2 pb-6">
      <div className="-mx-1 flex items-center justify-between gap-3">
        <h2
          id="overlap-title"
          tabIndex={-1}
          className="text-ink optical rounded-sm px-1 text-[1.125rem] font-extrabold tracking-[-0.02em]"
        >
          {items.length} instalaciones en este punto
        </h2>
        <button
          type="button"
          onClick={onClose}
          className="press text-muted hover-fine:bg-[rgb(15_29_46/6%)] hover-fine:text-ink grid size-11 shrink-0 place-items-center rounded-xl"
          aria-label="Cerrar la lista de instalaciones"
        >
          <CloseIcon className="size-[1.125rem]" />
        </button>
      </div>
      <p className="text-muted text-[0.8125rem] leading-[1.15rem]">
        Comparten ubicación en el mapa, pero son instalaciones distintas.
      </p>
      <ul className="-mx-2.5 flex flex-col">
        {items.map((item) => (
          <li key={item.key}>
            <button
              type="button"
              data-overlap-item={item.key}
              onClick={() => onSelect(item.key)}
              className="station-row grid w-full grid-cols-[auto_minmax(0,1fr)] items-center gap-3 rounded-xl px-2.5 py-2.5 text-left"
            >
              <span
                className={`overlap-icon ${item.kind === "charging" ? "overlap-icon-charging" : ""}`}
                aria-hidden="true"
              >
                {item.kind === "charging" ? (
                  <BoltIcon className="size-4" />
                ) : (
                  <FuelPumpIcon className="size-4" />
                )}
              </span>
              <span className="min-w-0">
                <span className="text-ink block truncate text-[0.9375rem] font-bold">
                  <span className="sr-only">
                    {item.kind === "charging" ? "Recarga: " : "Gasolinera: "}
                  </span>
                  {item.title}
                </span>
                <span className="text-muted num block truncate text-[0.8125rem]">
                  {item.subtitle}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
