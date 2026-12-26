// «Mis descuentos»: la persona apunta el descuento que tiene en una marca
// (céntimos por litro o porcentaje). Se guarda solo en su navegador y se
// muestra como precio estimado junto al oficial, que no cambia.

import { useId, useState, type FormEvent } from "react";

import {
  DISCOUNT_LIMITS,
  describeDiscount,
  type DiscountKind,
} from "@/domain/brand-discounts";

import { BrandSelect } from "./brand-select";
import { useDiscounts } from "./use-discounts";

export function DiscountsEditor({ brands }: { brands: readonly string[] }) {
  const id = useId();
  const { discounts, status, save } = useDiscounts();
  const [open, setOpen] = useState(false);
  const [brand, setBrand] = useState("");
  const [kind, setKind] = useState<DiscountKind>("cents");
  const [amount, setAmount] = useState("");
  const [message, setMessage] = useState("");

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const value = Number(amount.replace(",", "."));
    if (!brand) {
      setMessage("Elige una marca.");
      return;
    }
    if (!(value > 0 && value <= DISCOUNT_LIMITS[kind])) {
      setMessage(
        kind === "cents"
          ? `Indica entre 0,1 y ${DISCOUNT_LIMITS.cents} céntimos por litro.`
          : `Indica entre 0,1 y ${DISCOUNT_LIMITS.percent} %.`,
      );
      return;
    }
    if (!save(brand, { brand, kind, value })) {
      setMessage("Has llegado al máximo de 20 descuentos. Quita alguno.");
      return;
    }
    setMessage(`Descuento de ${brand} guardado.`);
    setAmount("");
  }

  return (
    <details
      className="discounts-editor"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        Mis descuentos
        {discounts.length > 0 ? (
          <span className="num"> ({discounts.length})</span>
        ) : null}
      </summary>
      <p className="text-muted mt-2 text-[0.8125rem] leading-5">
        Apunta el descuento de tu tarjeta o app de una marca. Se guarda solo en
        este navegador y se muestra como precio estimado junto al oficial de
        MITECO, que no cambia ni el orden del ranking.
      </p>
      {status === "blocked" ? (
        <p className="mt-2 text-[0.8125rem] text-amber-900" role="status">
          Tu navegador no permite guardar datos: los descuentos valen solo
          mientras tengas esta página abierta.
        </p>
      ) : null}
      {discounts.length > 0 ? (
        <ul className="mt-3 flex flex-col gap-1.5">
          {discounts.map((discount) => (
            <li
              key={discount.brand}
              className="bg-mist flex items-center justify-between gap-2 rounded-xl py-1 pr-1 pl-3 text-[0.875rem]"
            >
              <span>
                <b>{discount.brand}</b>{" "}
                <span className="num text-ink-2">
                  −{describeDiscount(discount)}
                </span>
              </span>
              <button
                type="button"
                className="link-action press px-2"
                onClick={() => {
                  save(discount.brand, null);
                  setMessage(`Descuento de ${discount.brand} quitado.`);
                }}
              >
                Quitar<span className="sr-only"> {discount.brand}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <form
        className="mt-3 grid grid-cols-[minmax(0,1fr)_5rem_6.5rem] items-end gap-2"
        onSubmit={onSubmit}
      >
        <label className="flex min-w-0 flex-col gap-1 text-[0.75rem] font-bold">
          Marca
          <BrandSelect
            id={`${id}-brand`}
            className="control h-11"
            emptyLabel="Elige…"
            open={open}
            brands={brands}
            value={brand}
            onChange={setBrand}
          />
        </label>
        <label className="flex flex-col gap-1 text-[0.75rem] font-bold">
          Descuento
          <input
            className="control num h-11"
            inputMode="decimal"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1 text-[0.75rem] font-bold">
          Unidad
          <select
            className="control h-11"
            value={kind}
            onChange={(event) => setKind(event.target.value as DiscountKind)}
          >
            <option value="cents">cént./L</option>
            <option value="percent">%</option>
          </select>
        </label>
        <button type="submit" className="btn btn-soft col-span-3">
          Guardar descuento
        </button>
      </form>
      <p className="text-muted mt-2 text-[0.8125rem]" role="status">
        {message}
      </p>
    </details>
  );
}
