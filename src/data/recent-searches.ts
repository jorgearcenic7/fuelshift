export const RECENT_KEY = "fuelshift:lugares:v1";
export const MAX_RECENT = 6;
// Un par de coordenadas escrito a mano es una ubicación precisa: no se guarda.
const COORDINATES = /-?\d{1,3}[.,]\d{3,}\D+\d{1,3}[.,]\d{3,}/;
export function parseRecent(raw: string | null): string[] {
  try {
    const value: unknown = JSON.parse(raw ?? "[]");
    if (!Array.isArray(value)) return [];
    return [
      ...new Set(
        value.filter(
          (entry): entry is string =>
            typeof entry === "string" &&
            entry.trim().length >= 2 &&
            entry.length <= 100 &&
            !/[\r\n]/.test(entry) &&
            !COORDINATES.test(entry),
        ),
      ),
    ].slice(0, MAX_RECENT);
  } catch {
    return [];
  }
}
export function addRecent(entries: string[], label: string) {
  return parseRecent(JSON.stringify([label.trim(), ...entries]));
}
