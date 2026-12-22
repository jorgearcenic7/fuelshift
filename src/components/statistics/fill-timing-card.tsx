"use client";

// «¿Lleno hoy o espero?» en Estadísticas. Lee el histórico nacional diario ya
// publicado y lo describe; no predice nada.

import { useEffect, useState, useSyncExternalStore } from "react";

import {
  fetchNationalHistory,
  type NationalHistory,
} from "@/data/price-history";
import type { StatisticsFuel } from "@/data/statistics-snapshot";
import { madridDate } from "@/domain/fill-phrases";
import {
  describeFillTiming,
  WEEKDAY_NAMES,
  weekdayOf,
} from "@/domain/fill-timing";
import { FUEL_LABELS } from "@/domain/stations";

const subscribeToNothing = () => () => {};

const cents = (euros: number) =>
  (Math.abs(euros) * 100).toLocaleString("es-ES", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });

const shortDate = (date: string) => {
  const [year, month, day] = date.split("-");
  return `${day}/${month}/${year}`;
};

export function FillTimingCard({ fuel }: { fuel: StatisticsFuel }) {
  const [history, setHistory] = useState<NationalHistory | null | "error">(
    null,
  );
  useEffect(() => {
    let active = true;
    fetchNationalHistory()
      .then((value) => {
        if (active) setHistory(value ?? "error");
      })
      .catch(() => {
        if (active) setHistory("error");
      });
    return () => {
      active = false;
    };
  }, []);
  // «Hoy» solo existe en el navegador, con la fecha de la visita.
  const today = useSyncExternalStore(
    subscribeToNothing,
    () => madridDate(new Date()),
    () => null,
  );

  if (history === null || history === "error") return null;
  const timing = describeFillTiming(
    history.entries.flatMap((entry) => {
      const mean = entry.fuels[fuel]?.mean;
      return mean === undefined ? [] : [{ date: entry.date, mean }];
    }),
  );
  if (!timing) return null;

  const headline =
    timing.change === null
      ? "Aún no hay datos de hace tres días para ver la tendencia"
      : timing.trend === "flat"
        ? "Los precios apenas se han movido en los últimos tres días"
        : `Han ${timing.trend === "down" ? "bajado" : "subido"} ${cents(timing.change)} cént./L en los últimos tres días`;
  const weekday = timing.cheapestWeekday;
  const todayIsCheapest =
    weekday !== null && today !== null && weekdayOf(today) === weekday.day;

  return (
    <section className="fill-timing" aria-labelledby="fill-timing-title">
      <h2 id="fill-timing-title">¿Lleno hoy o espero?</h2>
      <p className="fill-timing-headline">{headline}.</p>
      {weekday ? (
        <p>
          En las últimas {weekday.weeks} semanas, el{" "}
          {WEEKDAY_NAMES[weekday.day]} ha sido el día más barato:{" "}
          {cents(weekday.advantage)} cént./L por debajo de los días de
          alrededor.
          {todayIsCheapest ? ` Hoy es ${WEEKDAY_NAMES[weekday.day]}.` : ""}
        </p>
      ) : (
        <p>Ningún día de la semana destaca por ser más barato.</p>
      )}
      <p className="fill-timing-note">
        Medias nacionales de {FUEL_LABELS[fuel]} hasta el{" "}
        {shortDate(timing.latest.date)}. Es lo que han hecho los precios, no una
        predicción.
      </p>
    </section>
  );
}
