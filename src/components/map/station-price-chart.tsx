"use client";

// Evolución del precio de una gasolinera en los últimos 90 días (ADR 0019).
// SVG propio: línea del precio diario, mínimo y máximo con su fecha. Los
// primeros días la serie es corta y se dice cuántos días hay.

import { useEffect, useState } from "react";

import {
  fetchStationHistory,
  STATION_HISTORY_FUELS,
  type StationHistory,
  type StationHistoryFuel,
} from "@/data/station-history";
import { PERIODS, stationWindow } from "@/domain/station-period";
import type { FuelCode } from "@/domain/stations";

const WIDTH = 300;
const HEIGHT = 84;
const PAD = 6;

const formatPrice = (value: number) =>
  value.toLocaleString("es-ES", {
    minimumFractionDigits: 3,
    maximumFractionDigits: 3,
  });
const shortDate = (date: string) => {
  const [, month, day] = date.split("-");
  return `${Number(day)}/${Number(month)}`;
};

export function StationPriceChart({
  stationId,
  provinceId,
  fuel,
}: {
  stationId: string;
  provinceId: string;
  fuel: FuelCode;
}) {
  const [period, setPeriod] = useState<number>(90);
  const [history, setHistory] = useState<
    { province: string; value: StationHistory | null } | undefined
  >();
  useEffect(() => {
    let active = true;
    void fetchStationHistory(provinceId).then((value) => {
      if (active) setHistory({ province: provinceId, value });
    });
    return () => {
      active = false;
    };
  }, [provinceId]);

  if (!(STATION_HISTORY_FUELS as readonly string[]).includes(fuel)) return null;
  if (!history || history.province !== provinceId) return null;
  if (history.value === null)
    return (
      <p role="status" className="text-muted mt-3 text-sm">
        El histórico de esta zona no está disponible ahora.
      </p>
    );
  const series = history.value.series(stationId, fuel as StationHistoryFuel);
  const dates = history.value.dates;
  const points = stationWindow(dates, series ?? [], period);
  const controls = (
    <fieldset className="mt-3">
      <legend className="text-ink text-sm font-bold">
        Precio de esta estación
      </legend>
      <div className="flex flex-wrap gap-1">
        {PERIODS.map((days) => (
          <button
            key={days}
            type="button"
            className="press aria-pressed:bg-night text-ink-2 min-h-11 rounded-xl px-2 text-xs font-bold aria-pressed:text-white"
            aria-pressed={days === period}
            onClick={() => setPeriod(days)}
          >
            {days} días
          </button>
        ))}
      </div>
      {dates.length > 0 && (
        <p className="text-muted text-xs">
          Hasta el {shortDate(dates.at(-1)!)} · {points.length} de {period} días
          con datos
        </p>
      )}
    </fieldset>
  );
  if (points.length < 2) {
    return (
      <>
        {controls}
        <p role="status" className="text-muted mt-2 text-sm">
          {points.length
            ? "Solo hay una observación en este periodo."
            : "Sin observaciones para este periodo."}
        </p>
      </>
    );
  }

  const prices = points.map(({ price }) => price);
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  const span = max - min || 0.001;
  const x = (age: number) =>
    PAD + ((period - 1 - age) * (WIDTH - 2 * PAD)) / (period - 1);
  const y = (price: number) =>
    PAD + ((max - price) * (HEIGHT - 2 * PAD)) / span;
  // Los huecos interrumpen la línea; un dato aislado sigue siendo visible.
  const line = points
    .map(({ price, age }, index) => {
      const command = points[index - 1]?.age === age + 1 ? "L" : "M";
      return command + x(age).toFixed(1) + "," + y(price).toFixed(1);
    })
    .join(" ");
  const lowest = points.find(({ price }) => price === min)!;
  const highest = points.find(({ price }) => price === max)!;
  const last = points.at(-1)!;

  return (
    <figure className="station-chart mt-4">
      <figcaption>{controls}</figcaption>
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        className="mt-2 h-[5.25rem] w-full"
        role="img"
        aria-label={`Precio diario desde el ${shortDate(points[0]!.date)} hasta el ${shortDate(last.date)}: mínimo ${formatPrice(min)} €/L el ${shortDate(lowest.date)} y máximo ${formatPrice(max)} €/L el ${shortDate(highest.date)}.`}
      >
        <line
          x1={PAD}
          x2={WIDTH - PAD}
          y1={y(min)}
          y2={y(min)}
          stroke="var(--line)"
          strokeDasharray="3 4"
        />
        <path
          d={line}
          fill="none"
          stroke="var(--accent)"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        {points.map(({ date, age, price }) => (
          <circle
            key={date}
            cx={x(age)}
            cy={y(price)}
            r={date === last.date ? 3.5 : 1.5}
            fill="var(--accent)"
          />
        ))}
      </svg>
      <div className="num mt-1 flex justify-between text-[0.75rem]">
        <span className="text-positive-strong font-bold">
          Mín. {formatPrice(min)} · {shortDate(lowest.date)}
        </span>
        <span className="text-ink-2 font-bold">
          Máx. {formatPrice(max)} · {shortDate(highest.date)}
        </span>
      </div>
    </figure>
  );
}
