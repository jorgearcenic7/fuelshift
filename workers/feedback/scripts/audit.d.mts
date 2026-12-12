export interface FeedbackAuditEnvironment {
  FEEDBACK_AUDIT_ENABLED?: string;
  CLOUDFLARE_ACCOUNT_ID?: string;
  FEEDBACK_DATABASE_ID?: string;
  CLOUDFLARE_FEEDBACK_AUDIT_TOKEN?: string;
}

export interface FeedbackAuditCheck {
  name: string;
  ok: boolean;
  detail: string;
}

export interface FeedbackAuditReport {
  enabled: boolean;
  ok: boolean;
  checks: FeedbackAuditCheck[];
}

export function auditFeedback(
  env?: FeedbackAuditEnvironment,
  dependencies?: {
    fetchImpl?: (url: string, init: RequestInit) => Promise<Response>;
  },
): Promise<FeedbackAuditReport>;
