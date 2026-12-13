import { MONEY_AMOUNT_REGEX } from "@fincore/shared-types";
import { ValidationError } from "../../core/errors";

const SCALE = 10_000n;

/**
 * Parses a strictly validated decimal string (up to 4 decimal places) into fixed-point bigint micros.
 * Never uses IEEE-754 floating-point arithmetic.
 */
export function parseMoneyToMicros(raw: string): bigint {
  if (typeof raw !== "string" || !MONEY_AMOUNT_REGEX.test(raw)) {
    throw new ValidationError(`Invalid monetary amount '${String(raw)}'`);
  }
  const [wholePart, fracPart = ""] = raw.split(".");
  const whole = BigInt(wholePart!);
  const paddedFrac = fracPart.padEnd(4, "0");
  const frac = BigInt(paddedFrac);
  return whole * SCALE + frac;
}

/**
 * Parses a signed PostgreSQL NUMERIC(19,4) string (which may be negative on system clearing wallets)
 * into signed bigint micros.
 */
export function parseSignedMoneyToMicros(raw: string): bigint {
  const trimmed = raw.trim();
  const negative = trimmed.startsWith("-");
  const unsigned = negative ? trimmed.slice(1) : trimmed;
  if (!MONEY_AMOUNT_REGEX.test(unsigned)) {
    throw new ValidationError(`Invalid signed monetary value '${raw}'`);
  }
  const micros = parseMoneyToMicros(unsigned);
  return negative ? -micros : micros;
}

/**
 * Formats signed bigint micros into an exact 4-decimal-place string (e.g. "125.5000").
 */
export function formatMicrosToMoney(micros: bigint): string {
  const negative = micros < 0n;
  const abs = negative ? -micros : micros;
  const whole = abs / SCALE;
  const frac = (abs % SCALE).toString().padStart(4, "0");
  return `${negative ? "-" : ""}${whole.toString()}.${frac}`;
}
