/** «Llenar el depósito en cada parada»: en el buscador y junto al resultado. */
export function FillTankToggle({
  checked,
  disabled = false,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (fillTank: boolean) => void;
}) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-3 px-1">
      <input
        type="checkbox"
        className="trip-checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="text-ink-2 text-[0.8125rem] leading-4 font-bold">
        Llenar el depósito en cada parada
      </span>
    </label>
  );
}
