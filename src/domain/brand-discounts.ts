// Descuentos por marca que la persona indica (tarjetas de fidelización, apps
// de la marca). Son suyos: se guardan solo en su navegador y nunca sustituyen
// al precio oficial, que se sigue mostrando y ordenando igual. El precio con
// descuento es una estimación: cada programa tiene sus condiciones.

export type DiscountKind = "cents" | "percent";

export interface BrandDiscount {
  /** Rótulo tal como lo publica MITECO. */
  brand: string;
  kind: DiscountKind;
  /** Céntimos por litro (0,1–50) o porcentaje (0,1–30). */
  value: number;
}

export const DISCOUNTS_KEY = "fuelshift:descuentos:v1";
export const MAX_DISCOUNTS = 20;
export const DISCOUNT_LIMITS: Record<DiscountKind, number> = {
  cents: 50,
  percent: 30,
};

export function isValidDiscount(value: unknown): value is BrandDiscount {
  if (!value || typeof value !== "object") return false;
  const { brand, kind, value: amount } = value as Record<string, unknown>;
  return (
    typeof brand === "string" &&
    brand.trim().length > 0 &&
    brand.length <= 80 &&
    (kind === "cents" || kind === "percent") &&
    typeof amount === "number" &&
    Number.isFinite(amount) &&
    amount > 0 &&
    amount <= DISCOUNT_LIMITS[kind]
  );
}

/** Lista guardada: descarta lo inválido y deja un descuento por marca. */
export function parseDiscounts(raw: string | null): BrandDiscount[] {
  if (!raw) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  const byBrand = new Map<string, BrandDiscount>();
  for (const item of data) {
    if (isValidDiscount(item) && !byBrand.has(item.brand))
      byBrand.set(item.brand, {
        brand: item.brand,
        kind: item.kind,
        value: item.value,
      });
  }
  return [...byBrand.values()].slice(0, MAX_DISCOUNTS);
}

/** Precio estimado con el descuento, redondeado a los tres decimales de MITECO. */
export function discountedPrice(
  price: number,
  discount: BrandDiscount,
): number {
  const raw =
    discount.kind === "cents"
      ? price - discount.value / 100
      : price * (1 - discount.value / 100);
  return Math.max(0, Math.round(raw * 1000) / 1000);
}

export function discountFor(
  discounts: readonly BrandDiscount[],
  brand: string | null,
): BrandDiscount | null {
  if (!brand) return null;
  return discounts.find((discount) => discount.brand === brand) ?? null;
}

export function describeDiscount(discount: BrandDiscount): string {
  const amount = discount.value.toLocaleString("es-ES", {
    maximumFractionDigits: 1,
  });
  return discount.kind === "cents" ? `${amount} cént./L` : `${amount} %`;
}
