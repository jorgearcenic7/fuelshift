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
  const series = history.value?.series(stationId, fuel as StationHistoryFuel);
  const dates = history.value?.dates ?? [];
  const points = (series ?? [])
    .map((price, index) => ({ price, date: dates[index]! }))
    .filter(
      (point): point is { price: number; date: string } => point.price !== null,
    );

  if (points.length < 2) {
    return (
      <p className="text-muted mt-3 text-[0.8125rem] leading-5">
        La gráfica de precio de esta gasolinera se completa día a día (
        {points.length} de 90 días guardados).
      </p>
    );
  }

  const prices = points.map(({ price }) => price);
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  const span = max - min || 0.001;
  const x = (index: number) =>
    PAD + (index * (WIDTH - 2 * PAD)) / (points.length - 1);
  const y = (price: number) =>
    PAD + ((max - price) * (HEIGHT - 2 * PAD)) / span;
  const line = points
    .map(({ price }, index) => `${x(index).toFixed(1)},${y(price).toFixed(1)}`)
    .join(" ");
  const lowest = points.find(({ price }) => price === min)!;
  const highest = points.find(({ price }) => price === max)!;
  const last = points.at(-1)!;

  return (
    <figure className="station-chart mt-4">
      <figcaption className="text-ink text-[0.875rem] font-extrabold">
        Precio en los últimos {points.length} días
      </figcaption>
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
        <polyline
          points={line}
          fill="none"
          stroke="var(--accent)"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <circle
          cx={x(points.length - 1)}
          cy={y(last.price)}
          r="3.5"
          fill="var(--accent)"
        />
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
