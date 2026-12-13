import { z } from "zod";

export const USER_ROLES = [
  "CUSTOMER",
  "SUPPORT_AGENT",
  "OPERATIONS_ANALYST",
  "FINANCE_ADMIN",
  "PLATFORM_ADMIN",
] as const;

export type UserRole = (typeof USER_ROLES)[number];

export const CURRENCIES = ["USD", "EUR", "GBP"] as const;
export type CurrencyCode = (typeof CURRENCIES)[number];

/**
 * Monetary amounts are always represented as exact decimal strings (never JS float)
 * matching PostgreSQL NUMERIC(19, 4).
 */
export const MONEY_AMOUNT_REGEX = /^(0|[1-9]\d{0,14})(\.\d{1,4})?$/;

export const MoneyAmountSchema = z
  .string()
  .regex(MONEY_AMOUNT_REGEX, "Amount must be a non-negative decimal with up to 4 fractional digits");

export interface ApiErrorEnvelope {
  error: {
    code: string;
    message: string;
    details?: unknown;
    correlationId: string;
    timestamp: string;
  };
}

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}
