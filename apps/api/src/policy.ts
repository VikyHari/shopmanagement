/**
 * Control limits. THESE ARE PLACEHOLDER DEFAULTS pending owner decision Q-12 (see docs/OPEN_QUESTIONS.md).
 * They live in one place so the owner's numbers can be dropped in without touching the logic.
 */
export const POLICY = {
  /** Free-issue documents (staff meal, complimentary, sample) one person may raise per business day. */
  freeIssueDocsPerUserPerDay: 3,
  /** Wastage/damage/expiry write-offs worth more than this (paise, at cost) need a partner's approval. */
  writeOffApprovalThresholdPaise: 50_000,
  /** Expenses above this (paise) need another person's approval before they are recorded. */
  expenseApprovalThresholdPaise: 100_000,
  /** Supplier payments above this (paise) need another owner's approval before they are made. */
  supplierPaymentApprovalThresholdPaise: 100_000,
} as const;

export const FREE_ISSUE_TYPES = ["staff_meal", "complimentary", "sample"] as const;
export const WRITE_OFF_TYPES = ["wastage", "damage", "expiry"] as const;
export type OutwardType = (typeof FREE_ISSUE_TYPES)[number] | (typeof WRITE_OFF_TYPES)[number] | "supplier_return";

/** Wastage reasons from the business requirements (MP section 13). */
export const WASTAGE_REASONS = ["overcooking", "preparation_error", "expired_food", "spoilage", "customer_return", "equipment_failure", "accidental_damage"] as const;
