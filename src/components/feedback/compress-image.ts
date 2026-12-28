import { FEEDBACK_LIMITS } from "@/domain/feedback";

/** Lado mayor tras reducir: el texto de una captura de móvil sigue legible. */
const MAX_SIDE = 1600;
const QUALITIES = [0.82, 0.7, 0.55];

/** Tamaño que cabe en `max` por lado, sin ampliar ni deformar. */
export function fitWithin(
  width: number,
  height: number,
  max: number,
): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

function toJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) =>
        blob && blob.type === "image/jpeg"
          ? resolve(blob)
          : reject(new Error("JPEG no disponible")),
      "image/jpeg",
      quality,
    ),
  );
}

async function toBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  // Por trozos: pasar todos los bytes como argumentos desborda la pila.
  for (let start = 0; start < bytes.length; start += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
  return btoa(binary);
}

/**
 * Dibuja la imagen de nuevo y la guarda como JPEG en base64 dentro del límite.
 * Al redibujarla solo quedan los píxeles: se pierden la ubicación, la fecha y
 * el modelo de móvil que llevan las fotos.
 */
export async function compressImage(file: Blob): Promise<string> {
  const bitmap = await createImageBitmap(file, {
    imageOrientation: "from-image",
  });
  try {
    for (let side = MAX_SIDE; side >= 400; side *= 0.75) {
      const size = fitWithin(bitmap.width, bitmap.height, side);
      const canvas = document.createElement("canvas");
      canvas.width = size.width;
      canvas.height = size.height;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Lienzo no disponible");
      // JPEG no tiene transparencia: sin fondo, un PNG transparente sale negro.
      context.fillStyle = "#fff";
      context.fillRect(0, 0, size.width, size.height);
      context.drawImage(bitmap, 0, 0, size.width, size.height);
      for (const quality of QUALITIES) {
        const blob = await toJpeg(canvas, quality);
        if (blob.size <= FEEDBACK_LIMITS.imageMaxBytes) return toBase64(blob);
      }
    }
  } finally {
    bitmap.close();
  }
  throw new Error("Imagen demasiado grande");
}
