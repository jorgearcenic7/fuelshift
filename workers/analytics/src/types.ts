/** Subconjunto de Analytics Engine usado para eventos de vocabulario cerrado. */
export interface AnalyticsEngineLike {
  writeDataPoint(point: { blobs: string[]; doubles: number[] }): void;
}

export interface Env {
  ANALYTICS_ENABLED?: string;
  ALLOWED_ORIGINS?: string;
  ANALYTICS?: AnalyticsEngineLike;
}
