// Servidor estático mínimo para las pruebas E2E: sirve la exportación de
// Next.js (`out/`) en 127.0.0.1. Tipos MIME explícitos para no depender del
// registro del sistema (en Windows puede servir .mjs como texto y romper el
// worker de MapLibre). Solo para desarrollo local y CI; nunca se despliega.
import { createReadStream, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize, resolve, sep } from "node:path";

const ROOT = resolve(process.argv[2] ?? "out");
const PORT = Number(process.argv[3] ?? 4173);
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".webmanifest": "application/manifest+json",
};

function resolvePath(url) {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(url, "http://local").pathname);
  } catch {
    return null;
  }
  const target = normalize(join(ROOT, pathname));
  // Nada fuera de la carpeta servida.
  if (target !== ROOT && !target.startsWith(ROOT + sep)) return null;
  try {
    const stats = statSync(target);
    return stats.isDirectory() ? join(target, "index.html") : target;
  } catch {
    return null;
  }
}

createServer((request, response) => {
  const file = resolvePath(request.url ?? "/");
  let found = null;
  try {
    if (file && statSync(file).isFile()) found = file;
  } catch {
    found = null;
  }
  if (!found) {
    response.writeHead(404, { "Content-Type": "text/html; charset=utf-8" });
    createReadStream(join(ROOT, "404.html"))
      .on("error", () => response.end("No encontrado"))
      .pipe(response);
    return;
  }
  response.writeHead(200, {
    "Content-Type": TYPES[extname(found)] ?? "application/octet-stream",
    "Cache-Control": "no-store",
  });
  createReadStream(found).pipe(response);
}).listen(PORT, "127.0.0.1", () => {
  console.log(`Sirviendo ${ROOT} en http://127.0.0.1:${PORT}`);
});
