// Finnish postal codes: always five ASCII digits as a string, leading zeros preserved.
// Used by the ETL and the browser app.

/** A validated postal code such as `00100`. Only the functions below create one. */
export type PostalCode = string & { readonly __brand: 'PostalCode' };

const FIVE_DIGITS = /^\d{5}$/;

/** True when `value` is already a valid postal code string. Never throws. */
export function isPostalCode(value: unknown): value is PostalCode {
  return typeof value === 'string' && FIVE_DIGITS.test(value);
}

/**
 * Parses text as a postal code. Surrounding whitespace is removed; the rest must be exactly
 * five ASCII digits. Short digit strings are not padded: a lost leading zero in text means
 * the source is broken.
 */
export function parsePostalCode(text: string): PostalCode {
  if (typeof text !== 'string') {
    throw new TypeError(`postal code must be a string, got ${typeName(text)}`);
  }
  const trimmed = text.trim();
  if (!isPostalCode(trimmed)) {
    throw new RangeError(`not a postal code: ${JSON.stringify(text)}`);
  }
  return trimmed;
}

/** Converts an integer 0–99999 to a postal code, padding it with leading zeros. */
export function postalCodeFromNumber(n: number): PostalCode {
  if (typeof n !== 'number') {
    throw new TypeError(`postal code number must be a number, got ${typeName(n)}`);
  }
  if (!Number.isInteger(n) || n < 0 || n > 99999) {
    throw new RangeError(`not a postal code number: ${String(n)}`);
  }
  return String(n).padStart(5, '0') as PostalCode;
}

function typeName(value: unknown): string {
  return value === null ? 'null' : typeof value;
}
