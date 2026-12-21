/**
 * Subconjunto de las APIs de Cloudflare que usa la salida UE. Se declaran aquí,
 * como en el Worker de rutas, para no añadir dependencias de tipos y poder
 * probar el código en Node. `jurisdiction` y `getByName` siguen
 * https://developers.cloudflare.com/durable-objects/api/namespace/.
 */
export interface DurableObjectStubLike {
  fetch(request: Request): Promise<Response>;
}

export interface JurisdictionNamespaceLike {
  getByName(name: string): DurableObjectStubLike;
}

export interface DurableObjectNamespaceLike {
  jurisdiction(name: "eu"): JurisdictionNamespaceLike;
}

export interface Env {
  /** Secreto de Wrangler compartido con el secreto FUELSHIFT_EGRESS_TOKEN de GitHub. */
  EGRESS_TOKEN?: string;
  SALIDA: DurableObjectNamespaceLike;
}

export type Fetcher = (
  input: Request | string,
  init?: RequestInit,
) => Promise<Response>;
