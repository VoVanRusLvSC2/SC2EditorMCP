export type CheckState = "passed" | "failed" | "unsupported" | "inconclusive" | "not_checked";
export interface TestCheck {
  id: string;
  status: CheckState;
  required: boolean;
  reason?: string;
  evidence?: Record<string, unknown>;
}
