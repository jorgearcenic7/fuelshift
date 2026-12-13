import { useId, useLayoutEffect, useRef, useState } from "react";

import { formatQuantity } from "@/domain/routes/energy";
import type { FuelProfilePoint } from "@/domain/trip-plan/itinerary";
import { formatKilometres } from "@/lib/format";

// Nivel del depósito a lo largo del viaje: una sola serie (sin leyenda), la
// reserva mínima como referencia discontinua y un salto vertical en cada
// parada, con su número. Gráfico SVG propio, sin librería. El nombre es
// genérico («energía») para servir también a una batería en el futuro.

const HEIGHT = 128;
// Texto de 11 px como mínimo (DESIGN.md): margen izquierdo para «60 L».
const PAD = { top: 14, right: 10, bottom: 22, left: 38 };
// Ancho aproximado de «reserva» a 11 px seminegrita, con holgura.
const RESERVE_LABEL_WIDTH = 46;

export function EnergyLevelChart({
  profile,
  capacity,
  reserve,
  unit,
  storageName,
  smallStops = [],
}: {
  profile: readonly FuelProfilePoint[];
  capacity: number;
  reserve: number;
  unit: string;
  /** «depósito». */
  storageName: string;
  smallStops?: readonly number[];
}) {
  const frameRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(320);
  const [hover, setHover] = useState<number | null>(null);
  const titleId = useId();

  useLayoutEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const measure = () => setWidth(Math.max(220, frame.clientWidth));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(frame);
    return () => observer.disconnect();
  }, []);

  const total = profile.at(-1)?.distanceMeters ?? 0;
  if (profile.length < 2 || total <= 0 || capacity <= 0) return null;

  const plotWidth = width - PAD.left - PAD.right;
  const plotHeight = HEIGHT - PAD.top - PAD.bottom;
  const x = (meters: number) => PAD.left + (meters / total) * plotWidth;
  const y = (level: number) =>
    PAD.top +
    (1 - Math.min(Math.max(level, 0), capacity) / capacity) * plotHeight;

  const line = profile
    .map(
      (point, index) =>
        `${index === 0 ? "M" : "L"}${x(point.distanceMeters).toFixed(1)},${y(point.fuel).toFixed(1)}`,
    )
    .join(" ");
  const area = `${line} L${x(total).toFixed(1)},${y(0).toFixed(1)} L${x(0).toFixed(1)},${y(0).toFixed(1)} Z`;
  const minimum = Math.min(...profile.map((point) => point.fuel));
  const departures = profile.filter((point) => point.event === "departure");

  /** Nivel interpolado a una distancia (se toma el tramo, no el salto de la parada). */
  const levelAt = (meters: number) => {
    for (let index = 1; index < profile.length; index += 1) {
      const a = profile[index - 1];
      const b = profile[index];
      if (meters <= b.distanceMeters && b.distanceMeters > a.distanceMeters) {
        const t =
          (meters - a.distanceMeters) / (b.distanceMeters - a.distanceMeters);
        return a.fuel + (b.fuel - a.fuel) * Math.max(0, Math.min(1, t));
      }
    }
    return profile.at(-1)!.fuel;
  };
  const hoverLevel = hover === null ? null : levelAt(hover);

  // La etiqueta «reserva» no debe quedar cruzada por la línea. Un plan
  // eléctrico suele llegar justo a la reserva, así que el extremo derecho se
  // ocupa a menudo: se comprueba qué alturas recorre la línea bajo la etiqueta
  // (es continua, incluidos los saltos de las paradas) y se elige el lado libre.
  const reserveLabel = (() => {
    const span = RESERVE_LABEL_WIDTH + 4;
    const top = y(reserve) - 5 - 10;
    const bottom = y(reserve) - 5 + 2;
    const metersAt = (px: number) =>
      Math.max(0, Math.min(total, ((px - PAD.left) / plotWidth) * total));
    const clear = (fromPx: number, toPx: number) => {
      const from = metersAt(fromPx);
      const to = metersAt(toPx);
      const levels = [
        levelAt(from),
        levelAt(to),
        ...profile
          .filter(
            (point) =>
              point.distanceMeters >= from && point.distanceMeters <= to,
          )
          .map((point) => point.fuel),
      ];
      // y() decrece con el nivel: el nivel máximo da la altura superior.
      const lineTop = y(Math.max(...levels));
      const lineBottom = y(Math.min(...levels));
      return lineBottom < top || lineTop > bottom;
    };
    const right = width - PAD.right;
    if (clear(right - span, right))
      return { x: right, anchor: "end" as const, halo: false };
    if (clear(PAD.left, PAD.left + span))
      return { x: PAD.left + 4, anchor: "start" as const, halo: false };
    return { x: right, anchor: "end" as const, halo: true };
  })();

  const levelLabel = `Nivel ${storageName === "batería" ? "de la" : "del"} ${storageName}`;
  // Las paradas, con el mismo número que la lista y el mapa, también para
  // quien no ve el gráfico.
  const stopsSummary = departures
    .map((departure) => {
      const arrival = profile.find(
        (point) => point.event === "arrival" && point.stop === departure.stop,
      );
      return ` Parada ${departure.stop}, a ${formatKilometres(departure.distanceMeters)} de la salida: de ${formatQuantity(arrival?.fuel ?? departure.fuel, unit)} a ${formatQuantity(departure.fuel, unit)}.`;
    })
    .join("");
  const summary = `${levelLabel}: sales con ${formatQuantity(profile[0].fuel, unit)}, el mínimo es ${formatQuantity(minimum, unit)} (reserva ${formatQuantity(reserve, unit)}) y llegas con ${formatQuantity(profile.at(-1)!.fuel, unit)}.${stopsSummary}`;

  return (
    <figure className="flex flex-col gap-1.5">
      <figcaption
        id={titleId}
        className="text-ink-2 flex items-baseline justify-between gap-3 text-[0.8125rem] font-bold"
      >
        <span>{levelLabel}</span>
        <span className="text-muted num text-[0.75rem] font-semibold">
          {hover !== null && hoverLevel !== null
            ? `${formatKilometres(hover)} · ${formatQuantity(hoverLevel, unit)}`
            : `mínimo ${formatQuantity(minimum, unit)}`}
        </span>
      </figcaption>
      <div ref={frameRef} className="relative w-full">
        <svg
          width={width}
          height={HEIGHT}
          viewBox={`0 0 ${width} ${HEIGHT}`}
          role="img"
          aria-labelledby={titleId}
          aria-describedby={`${titleId}-summary`}
          className="block touch-pan-y"
          onPointerMove={(event) => {
            const box = event.currentTarget.getBoundingClientRect();
            const meters =
              ((event.clientX - box.left - PAD.left) / plotWidth) * total;
            setHover(Math.max(0, Math.min(total, meters)));
          }}
          onPointerLeave={() => setHover(null)}
        >
          {/* Rejilla mínima: depósito lleno y vacío. */}
          {[capacity, 0].map((level) => (
            <g key={level}>
              <line
                x1={PAD.left}
                x2={width - PAD.right}
                y1={y(level)}
                y2={y(level)}
                stroke="var(--line)"
              />
              <text
                x={PAD.left - 6}
                y={y(level) + 4}
                textAnchor="end"
                className="fill-[var(--muted)] text-[11px] font-semibold"
              >
                {Math.round(level)} {unit}
              </text>
            </g>
          ))}
          <path d={area} fill="var(--accent)" fillOpacity={0.12} />
          {/* Reserva mínima. */}
          <line
            x1={PAD.left}
            x2={width - PAD.right}
            y1={y(reserve)}
            y2={y(reserve)}
            stroke="var(--dear)"
            strokeWidth={1.5}
            strokeDasharray="4 4"
          />
          <path
            d={line}
            fill="none"
            stroke="var(--accent)"
            strokeWidth={2}
            strokeLinejoin="round"
          />
          {/* Tras la línea: si no hay lado libre, el halo la mantiene legible. */}
          <text
            x={reserveLabel.x}
            y={y(reserve) - 5}
            textAnchor={reserveLabel.anchor}
            data-reserve-label={reserveLabel.anchor}
            className="fill-[var(--muted)] text-[11px] font-semibold"
            {...(reserveLabel.halo
              ? {
                  stroke: "var(--surface)",
                  strokeWidth: 3,
                  paintOrder: "stroke",
                }
              : {})}
          >
            reserva
          </text>
          {departures.map((point) => (
            <g key={point.stop}>
              <circle
                cx={x(point.distanceMeters)}
                cy={y(point.fuel)}
                r={9}
                fill={
                  smallStops.includes(point.stop ?? -1)
                    ? "#a8740c"
                    : "var(--accent)"
                }
                stroke="var(--surface)"
                strokeWidth={2}
              />
              <text
                x={x(point.distanceMeters)}
                y={y(point.fuel) + 4}
                textAnchor="middle"
                className="fill-white text-[11px] font-extrabold"
              >
                {point.stop}
              </text>
            </g>
          ))}
          {hover !== null && hoverLevel !== null ? (
            <g pointerEvents="none">
              <line
                x1={x(hover)}
                x2={x(hover)}
                y1={PAD.top}
                y2={y(0)}
                stroke="var(--ink-2)"
                strokeOpacity={0.35}
              />
              <circle
                cx={x(hover)}
                cy={y(hoverLevel)}
                r={4}
                fill="var(--accent)"
                stroke="var(--surface)"
                strokeWidth={2}
              />
            </g>
          ) : null}
          <text
            x={PAD.left}
            y={HEIGHT - 6}
            className="fill-[var(--muted)] text-[11px] font-semibold"
          >
            Salida
          </text>
          <text
            x={width - PAD.right}
            y={HEIGHT - 6}
            textAnchor="end"
            className="fill-[var(--muted)] text-[11px] font-semibold"
          >
            {formatKilometres(total)}
          </text>
        </svg>
      </div>
      <p id={`${titleId}-summary`} className="sr-only">
        {summary}
      </p>
    </figure>
  );
}
