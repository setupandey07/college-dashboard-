/**
 * Phone Number Validation and Sanitization Utilities
 * Strictly enforces exactly 10 numeric digits (0–9) across the entire application.
 * Blocks alphabets, special characters, spaces, and '+' signs.
 */

export interface PhoneValidationResult {
  isValid: boolean;
  error?: string;
  normalized?: string;
}

export const EXACT_PHONE_ERROR_MESSAGE = 'Phone number must be exactly 10 digits.';

/**
 * Checks if a string is strictly 10 numeric digits (0-9).
 */
export function isValid10DigitPhone(raw: string | undefined | null): boolean {
  if (!raw) return false;
  return /^\d{10}$/.test(raw.trim());
}

/**
 * Strips disallowed characters in real-time as user types or pastes.
 * Allows ONLY numeric digits (0–9).
 * Blocks alphabets, special characters, spaces, and '+' signs.
 * Enforces maximum 10 digits to prevent typing or pasting more than 10 digits.
 */
export function sanitizePhoneInput(raw: string): string {
  if (!raw) return '';
  // Strip all non-digit characters (including +, spaces, dashes, letters, symbols)
  const digitsOnly = raw.replace(/\D/g, '');
  // Prevent more than 10 digits
  return digitsOnly.slice(0, 10);
}

/**
 * Normalizes a pre-filled phone value (e.g. from saved user profiles that may include
 * `+91`, leading `0`, spaces, or dashes) cleanly into a 10-digit mobile string.
 */
export function normalizePrefillPhone(raw: string | undefined | null): string {
  if (!raw) return '';
  const digitsOnly = raw.replace(/\D/g, '');
  if (!digitsOnly) return '';
  if (digitsOnly.length >= 12 && digitsOnly.startsWith('91')) {
    return digitsOnly.slice(2, 12);
  }
  if (digitsOnly.length === 11 && digitsOnly.startsWith('0')) {
    return digitsOnly.slice(1, 11);
  }
  return digitsOnly.slice(0, 10);
}

/**
 * KeyDown event handler for phone inputs to prevent non-digit characters at keyboard level.
 * Allows navigation keys, shortcuts (copy/paste/select all/undo),
 * and strictly blocks '+', letters, spaces, and other symbols.
 * Also blocks typing additional digits if already 10 digits (unless text is selected).
 */
export function handlePhoneKeyDown(e: React.KeyboardEvent<HTMLInputElement>): void {
  const allowedKeys = [
    'Backspace',
    'Delete',
    'Tab',
    'Escape',
    'Enter',
    'ArrowLeft',
    'ArrowRight',
    'ArrowUp',
    'ArrowDown',
    'Home',
    'End'
  ];
  if (allowedKeys.includes(e.key)) return;
  // Allow Ctrl/Cmd combinations like Ctrl+C, Ctrl+V, Ctrl+A, Ctrl+X, Ctrl+Z
  if (e.ctrlKey || e.metaKey) return;

  // Block non-digit keys (0-9 only). Specifically blocks '+', '-', 'e', spaces, letters, etc.
  if (!/^[0-9]$/.test(e.key)) {
    e.preventDefault();
    return;
  }

  // Prevent typing beyond 10 digits if input is already 10 digits and user hasn't selected text to replace
  const input = e.currentTarget;
  const currentLength = (input.value || '').length;
  const selectionStart = input.selectionStart ?? 0;
  const selectionEnd = input.selectionEnd ?? 0;
  const isReplacingSelection = selectionStart !== selectionEnd;

  if (currentLength >= 10 && !isReplacingSelection) {
    e.preventDefault();
  }
}

/**
 * Validates a phone number:
 * - Must be exactly 10 digits (0–9).
 * - Blocks +, spaces, letters, and special characters.
 * - If empty:
 *    - If required: invalid with error message.
 *    - If optional: valid with normalized ''.
 * - Returns error: "Phone number must be exactly 10 digits." (or with fieldLabel prefix if customized)
 */
export function validatePhoneNumber(
  raw: string | undefined | null,
  fieldLabel = 'Phone number',
  isRequired = true
): PhoneValidationResult {
  const trimmed = (raw || '').trim();

  const errorMessage =
    fieldLabel === 'Phone number'
      ? EXACT_PHONE_ERROR_MESSAGE
      : `${fieldLabel} must be exactly 10 digits.`;

  if (!trimmed) {
    if (isRequired) {
      return {
        isValid: false,
        error: errorMessage
      };
    }
    return {
      isValid: true,
      normalized: ''
    };
  }

  // Check if it consists of exactly 10 numeric digits
  if (!/^\d{10}$/.test(trimmed)) {
    return {
      isValid: false,
      error: errorMessage
    };
  }

  return {
    isValid: true,
    normalized: trimmed
  };
}

/**
 * Backend validator function: throws an error if the phone number is invalid.
 * Does NOT silently truncate or save incomplete numbers.
 */
export function assertValidPhoneNumber(
  phone: string | undefined | null,
  fieldName = 'Phone number',
  isRequired = false
): void {
  const res = validatePhoneNumber(phone, fieldName, isRequired);
  if (!res.isValid) {
    throw new Error(res.error || EXACT_PHONE_ERROR_MESSAGE);
  }
}
