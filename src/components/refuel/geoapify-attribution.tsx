const LINK = "text-ink-2 font-semibold underline underline-offset-[3px]";

export function GeoapifyAttribution({
  className = "text-muted mt-1 text-[0.75rem] leading-4",
}: {
  className?: string;
}) {
  // Texto exacto que Geoapify pide para el uso público del plan Free, confirmado
  // por escrito el 27-11-2026 (ADR 0007): «Powered by Geoapify | © OpenStreetMap
  // contributors». Acompaña a sugerencias, dirección elegida y rutas.
  return (
    <p className={className} lang="en">
      Powered by{" "}
      <a
        className={LINK}
        href="https://www.geoapify.com/"
        target="_blank"
        rel="noreferrer"
      >
        Geoapify
      </a>{" "}
      | ©{" "}
      <a
        className={LINK}
        href="https://www.openstreetmap.org/copyright"
        target="_blank"
        rel="noreferrer"
      >
        OpenStreetMap contributors
      </a>
    </p>
  );
}
