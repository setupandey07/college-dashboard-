/**
 * Phone Number Validation and Normalization Utilities
 * Supports Indian national (10-digit) and standard international (E.164) mobile numbers.
 */

export interface PhoneValidationResult {
  isValid: boolean;
  error?: string;
  normalized?: string;
}

/**
 * Strips disallowed characters in real-time as user types or pastes.
 * Allows only numeric digits and a single leading '+' sign.
 * Enforces maximum digit limits to prevent overflowing or pasting garbage.
 */
export function sanitizePhoneInput(raw: string): string {
  if (!raw) return '';

  const trimmed = raw.trim();
  const startsWithPlus = trimmed.startsWith('+');

  // Strip all non-digit characters
  const digitsOnly = trimmed.replace(/\D/g, '');

  if (startsWithPlus) {
    // E.164 international format max length is 15 digits (+ and up to 15 digits)
    const limitedDigits = digitsOnly.slice(0, 15);
    return `+${limitedDigits}`;
  } else {
    // National mobile number: max 10 digits (or 11 if leading zero)
    return digitsOnly.slice(0, 10);
  }
}

/**
 * KeyDown event handler for phone inputs to prevent non-digit characters at the keyboard level.
 * Allows navigation keys, shortcuts (copy/paste), and single leading '+'.
 */
export function handlePhoneKeyDown(e: React.KeyboardEvent<HTMLInputElement>): void {
  const allowedKeys = ['Backspace', 'Delete', 'Tab', 'Escape', 'Enter', 'ArrowLeft', 'ArrowRight', 'Home', 'End'];
  if (allowedKeys.includes(e.key)) return;
  if (e.ctrlKey || e.metaKey) return;
  
  if (e.key === '+') {
    const input = e.currentTarget;
    if (input.selectionStart === 0 && !input.value.includes('+')) {
      return;
    }
  }

  if (!/^[0-9]$/.test(e.key)) {
    e.preventDefault();
  }
}

/**
 * Validates a phone number according to institutional standards:
 * - 10-digit Indian mobile number (optionally prefixed with +91)
 * - Standard international format (10 to 15 digits with country code)
 */
export function validatePhoneNumber(
  raw: string,
  fieldLabel = 'Phone number',
  isRequired = true
): PhoneValidationResult {
  const trimmed = (raw || '').trim();

  if (!trimmed) {
    if (isRequired) {
      return {
        isValid: false,
        error: `${fieldLabel} is required.`
      };
    }
    return {
      isValid: true,
      normalized: ''
    };
  }

  // Check for invalid characters (only digits, spaces, hyphens, and leading + allowed in raw)
  if (!/^\+?[0-9\s\-]+$/.test(trimmed)) {
    return {
      isValid: false,
      error: `${fieldLabel} can only contain numbers and an optional '+' country code.`
    };
  }

  // Clean to digits with optional leading +
  const cleaned = sanitizePhoneInput(trimmed);
  const digitsOnly = cleaned.replace(/\D/g, '');

  if (cleaned.startsWith('+')) {
    // International or +91
    if (cleaned.startsWith('+91')) {
      const nationalPart = digitsOnly.slice(2);
      if (nationalPart.length < 10) {
        return {
          isValid: false,
          error: `${fieldLabel} must have 10 digits after the +91 country code (currently ${nationalPart.length}).`
        };
      }
      if (nationalPart.length > 10) {
        return {
          isValid: false,
          error: `${fieldLabel} cannot exceed 10 digits after +91.`
        };
      }
      if (!/^[6-9]/.test(nationalPart)) {
        return {
          isValid: false,
          error: `${fieldLabel} must start with 6, 7, 8, or 9 for a valid mobile number.`
        };
      }
      return {
        isValid: true,
        normalized: `+91 ${nationalPart.slice(0, 5)} ${nationalPart.slice(5)}`
      };
    }

    // Other international number
    if (digitsOnly.length < 10) {
      return {
        isValid: false,
        error: `${fieldLabel} is too short (must be at least 10 digits including country code).`
      };
    }
    if (digitsOnly.length > 15) {
      return {
        isValid: false,
        error: `${fieldLabel} cannot exceed 15 digits (ITU-T E.164).`
      };
    }

    return {
      isValid: true,
      normalized: cleaned
    };
  }

  // Without country code: standard 10-digit number
  if (digitsOnly.length < 10) {
    return {
      isValid: false,
      error: `${fieldLabel} must be exactly 10 digits (currently ${digitsOnly.length}).`
    };
  }

  if (digitsOnly.length > 10) {
    return {
      isValid: false,
      error: `${fieldLabel} cannot exceed 10 digits.`
    };
  }

  if (!/^[6-9]/.test(digitsOnly)) {
    return {
      isValid: false,
      error: `${fieldLabel} must begin with digit 6, 7, 8, or 9.`
    };
  }

  return {
    isValid: true,
    normalized: digitsOnly
  };
}
