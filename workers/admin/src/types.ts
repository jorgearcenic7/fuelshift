import type {
  D1Value,
  D1PreparedStatementLike,
} from "../../feedback/src/types";

export type Value = D1Value;
export interface Statement extends D1PreparedStatementLike {
  bind(...values: Value[]): Statement;
  all<T>(): Promise<{ results: T[] }>;
}
export interface AdminDB {
  prepare(sql: string): Statement;
  batch(statements: Statement[]): Promise<{ results: unknown[] }[]>;
}
export interface Env {
  ADMIN_ORIGIN?: string;
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  OWNER_EMAIL?: string;
  CF_ACCOUNT_ID?: string;
  RUM_SITE_TAG?: string;
  RUM_READ_TOKEN?: string;
  EVENTS_READ_TOKEN?: string;
  GITHUB_ACTIONS_READ_TOKEN?: string;
  FEEDBACK_DB?: AdminDB;
  ASSETS?: { fetch(request: Request): Promise<Response> };
}
export type Fetcher = typeof fetch;
