export const PERIODS = [7, 14, 21, 28, 90] as const;

export function stationWindow(
  dates: readonly string[],
  prices: readonly (number | null)[],
  days: number,
) {
  const end = Date.parse(dates.at(-1) ?? "");
  return dates.flatMap((date, index) => {
    const age = (end - Date.parse(date)) / 86400000;
    const price = prices[index];
    return Number.isInteger(age) && age >= 0 && age < days && price != null
      ? [{ date, price, age }]
      : [];
  });
}

/** La hora comunicada por MITECO es local y no declara zona. Solo se compara el día. */
export function priceDateLabel(local: string, today: string): string | null {
  const date = local.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{4}-\d{2}-\d{2}$/.test(today))
    return null;
  const age = (Date.parse(today) - Date.parse(date)) / 86400000;
  if (
    !Number.isInteger(age) ||
    age < 0 ||
    new Date(date).toISOString().slice(0, 10) !== date
  )
    return null;
  return age === 0 ? "hoy" : age === 1 ? "ayer" : "hace " + age + " días";
}
