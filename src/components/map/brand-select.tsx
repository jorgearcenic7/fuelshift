import { memo, useDeferredValue } from "react";

/** Miles de rótulos distintos: solo se vuelven a crear si cambia la lista. */
const BrandOptions = memo(function BrandOptions({
  brands,
}: {
  brands: readonly string[];
}) {
  return brands.map((brand) => (
    <option value={brand} key={brand}>
      {brand}
    </option>
  ));
});

/**
 * Desplegable de marcas. MITECO publica más de 3.000 rótulos y los paneles que
 * lo usan empiezan cerrados: hasta abrirlos solo existe la opción elegida. Al abrirlo, el
 * panel aparece al momento y las opciones llegan en un render diferido.
 */
export function BrandSelect({
  open,
  brands,
  value,
  onChange,
  id,
  emptyLabel = "Todas",
  className = "control",
}: {
  /** El panel que lo contiene está abierto. */
  open: boolean;
  brands: readonly string[];
  value: string;
  onChange: (brand: string) => void;
  id: string;
  /** Texto de la opción vacía. */
  emptyLabel?: string;
  className?: string;
}) {
  const complete = useDeferredValue(open, false);
  return (
    <select
      // Con otra clave se monta entero: añadir miles de opciones a un
      // desplegable ya montado obliga a React a buscar el sitio de cada una.
      key={complete ? "todas" : "elegida"}
      id={id}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className={className}
    >
      <option value="">{emptyLabel}</option>
      {complete ? (
        <BrandOptions brands={brands} />
      ) : value ? (
        <option value={value}>{value}</option>
      ) : null}
    </select>
  );
}
