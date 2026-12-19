// Servidor estático mínimo para las pruebas E2E: sirve la exportación de
// Next.js (`out/`) en 127.0.0.1. Tipos MIME explícitos para no depender del
// registro del sistema (en Windows puede servir .mjs como texto y romper el
// worker de MapLibre). Solo para desarrollo local y CI; nunca se despliega.
import {
  appendFileSync,
  createReadStream,
  readFileSync,
  statSync,
} from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize, resolve, sep } from "node:path";

const ROOT = resolve(process.argv[2] ?? "out");
const PORT = Number(process.argv[3] ?? 4173);
// Aplica la política general del artefacto, incluida la CSP ON/OFF del build.
const commonHeaders = {};
let commonRule = false;
for (const line of readFileSync(join(ROOT, "_headers"), "utf8").split(
  /\r?\n/,
)) {
  if (line === "/*") {
    commonRule = true;
    continue;
  }
  if (!line.trim() || line.startsWith("#")) continue;
  if (!line.startsWith("  ")) {
    commonRule = false;
    continue;
  }
  if (commonRule) {
    const colon = line.indexOf(":");
    commonHeaders[line.slice(0, colon).trim()] = line.slice(colon + 1).trim();
  }
}

// Este servidor solo escucha en loopback y no ofrece TLS. WebKit aplica la
// actualización también a 127.0.0.1; conservarla aquí impide cargar JS y CSS.
// El artefacto out/_headers y las cabeceras de producción no se modifican.
if (commonHeaders["Content-Security-Policy"]) {
  commonHeaders["Content-Security-Policy"] = commonHeaders[
    "Content-Security-Policy"
  ]
    .split(";")
    .filter((directive) => directive.trim() !== "upgrade-insecure-requests")
    .join(";");
}
// Diagnóstico local optativo: permite distinguir una respuesta enviada por el
// servidor de una petición retenida en navegador o interceptación de pruebas.
const HTTP_LOG = process.env.FUELSHIFT_E2E_HTTP_LOG;
let requestId = 0;
function recordHttp(entry) {
  if (HTTP_LOG)
    appendFileSync(
      HTTP_LOG,
      `${JSON.stringify({ at: Date.now(), pid: process.pid, ...entry })}\n`,
    );
}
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
  const id = ++requestId;
  const started = performance.now();
  recordHttp({ id, event: "request", url: request.url });
  response.on("finish", () =>
    recordHttp({
      id,
      event: "finish",
      status: response.statusCode,
      elapsedMs: performance.now() - started,
    }),
  );
  response.on("close", () =>
    recordHttp({
      id,
      event: "close",
      finished: response.writableFinished,
      elapsedMs: performance.now() - started,
    }),
  );
  const file = resolvePath(request.url ?? "/");
  let found = null;
  try {
    if (file && statSync(file).isFile()) found = file;
  } catch {
    found = null;
  }
  if (!found) {
    response.writeHead(404, {
      ...commonHeaders,
      "Content-Type": "text/html; charset=utf-8",
    });
    createReadStream(join(ROOT, "404.html"))
      .on("error", () => response.end("No encontrado"))
      .pipe(response);
    return;
  }
  response.writeHead(200, {
    ...commonHeaders,
    "Content-Type": TYPES[extname(found)] ?? "application/octet-stream",
    "Cache-Control": "no-store",
  });
  createReadStream(found).pipe(response);
}).listen(PORT, "127.0.0.1", () => {
  recordHttp({ event: "listening", port: PORT, root: ROOT });
  console.log(`Sirviendo ${ROOT} en http://127.0.0.1:${PORT}`);
});
