import { validation } from './errors.js';

/**
 * Money is integer minor units (cents) plus an ISO 4217 code. Amounts stay within
 * Number.MAX_SAFE_INTEGER; every operation checks it, so no silent precision loss can occur.
 * The database columns are bigint with range checks.
 */
export const MAX_MINOR = 100_000_000_000; // per price; orders allow totals up to MAX_SAFE_INTEGER

export const CURRENCY = /^[A-Z]{3}$/;

export function assertCurrency(code: string): void {
  if (!CURRENCY.test(code)) throw validation('invalid_currency', 'currency must be an ISO 4217 code');
}

export function assertMinor(value: number, field = 'amount'): void {
  if (!Number.isSafeInteger(value) || value < 0 || value > MAX_MINOR) {
    throw validation('invalid_amount', `${field} must be a non-negative integer in minor units`, { field });
  }
}

export function multiplyMinor(unitMinor: number, quantity: number): number {
  const result = unitMinor * quantity;
  if (!Number.isSafeInteger(result)) throw validation('amount_overflow', 'amount exceeds the supported range');
  return result;
}

export function sumMinor(values: readonly number[]): number {
  let total = 0;
  for (const value of values) {
    total += value;
    if (!Number.isSafeInteger(total)) throw validation('amount_overflow', 'amount exceeds the supported range');
  }
  return total;
}

/** pg returns bigint columns as strings; convert with a range check. */
export function fromBigint(value: string | number): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isSafeInteger(n)) throw new Error('bigint value outside the safe integer range');
  return n;
}
