import { useEffect, useRef, useState } from "react";

import { compressImage } from "./compress-image";

/** Imágenes de la sugerencia, ya reducidas; se envían tal como se ven aquí. */
export function ImagePicker({
  id,
  images,
  max,
  disabled,
  error,
  onChange,
}: {
  id: string;
  images: readonly string[];
  max: number;
  disabled: boolean;
  error?: string;
  onChange: (images: string[]) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const mounted = useRef(true);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  async function add(files: readonly File[]) {
    if (files.length === 0) return;
    setBusy(true);
    const room = max - images.length;
    const added: string[] = [];
    let failed = false;
    for (const file of files.slice(0, room)) {
      try {
        added.push(await compressImage(file));
      } catch {
        failed = true;
      }
    }
    if (!mounted.current) return;
    setBusy(false);
    setProblem(
      failed
        ? "No se ha podido leer alguna imagen. Prueba con una captura o una foto en JPG o PNG."
        : files.length > room
          ? `Solo caben ${max} imágenes.`
          : null,
    );
    if (added.length > 0) onChange([...images, ...added]);
  }

  const shown = problem ?? error;
  return (
    <div>
      <p className="text-muted mb-1.5 text-[0.75rem] font-bold">
        Imágenes (opcional)
      </p>
      <div className="flex flex-wrap items-center gap-3">
        {images.map((image, index) => (
          <div key={index} className="relative">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={`data:image/jpeg;base64,${image}`}
              alt={`Imagen ${index + 1}`}
              className="border-line size-20 rounded-xl border object-cover"
            />
            <button
              type="button"
              className="bg-night press absolute -top-2 -right-2 grid size-7 place-items-center rounded-full text-[1rem] leading-none font-bold text-white after:absolute after:-inset-2"
              aria-label={`Quitar la imagen ${index + 1}`}
              disabled={disabled}
              onClick={() => {
                setProblem(null);
                onChange(images.filter((_, position) => position !== index));
                inputRef.current?.focus();
              }}
            >
              <span aria-hidden="true">×</span>
            </button>
          </div>
        ))}
        {images.length < max ? (
          <label
            className="btn btn-soft focus-within:outline-accent min-h-11 cursor-pointer focus-within:outline-2 focus-within:outline-offset-2"
            aria-disabled={disabled || busy || undefined}
          >
            {busy ? "Preparando…" : "Añadir imagen"}
            <input
              ref={inputRef}
              id={`${id}-images`}
              type="file"
              className="sr-only"
              // Sin «image/*»: así el iPhone entrega JPEG en lugar de HEIC.
              accept="image/jpeg,image/png,image/webp"
              multiple
              disabled={disabled || busy}
              aria-describedby={`${id}-images-hint`}
              onChange={(event) => {
                const files = [...(event.target.files ?? [])];
                // Permite volver a elegir el mismo archivo.
                event.target.value = "";
                void add(files);
              }}
            />
          </label>
        ) : null}
      </div>
      <p
        id={`${id}-images-hint`}
        role={shown ? "alert" : undefined}
        className={`mt-1.5 text-[0.75rem] leading-4 ${shown ? "text-rose-700" : "text-muted"}`}
      >
        {shown ??
          `Hasta ${max} fotos o capturas. Se quitan la ubicación y los datos de la cámara; tapa tú lo que no quieras enseñar.`}
      </p>
    </div>
  );
}
