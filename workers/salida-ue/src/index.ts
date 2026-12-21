// Entrada del Worker: workerd solo admite manejadores y clases como exportaciones.
// La lógica y sus constantes están en salida.ts (docs/salida-ue.md).
import { handleRequest } from "./salida";
import type { Env } from "./types";

export { SalidaUE } from "./salida";

const worker = {
  fetch: (request: Request, env: Env) => handleRequest(request, env),
};

export default worker;
