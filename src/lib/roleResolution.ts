import { UserRole } from '../types';

export const VALID_USER_ROLES: ReadonlySet<UserRole> = new Set<UserRole>([
  'admin',
  'hod',
  'faculty',
  'lab_assistant',
  'caretaker',
  'security_guard',
  'associate_dean',
  'student'
]);

/**
 * Normalizes a raw role string to a recognized UserRole, or returns null (fail-closed).
 */
export function normalizeValidUserRole(role: unknown): UserRole | null {
  if (typeof role !== 'string') return null;
  const trimmed = role.trim().toLowerCase() as UserRole;
  return VALID_USER_ROLES.has(trimmed) ? trimmed : null;
}

/**
 * Fail-closed effective role resolver.
 * - `simulatedRole` is strictly ignored unless `actualRole === 'admin'`.
 * - Unknown, missing, or unauthenticated `actualRole` always resolves to `null` (never `'admin'`).
 */
export function resolveEffectiveRole(
  actualRole: UserRole | unknown,
  simulatedRole?: UserRole | unknown
): UserRole | null {
  const normalizedActual = normalizeValidUserRole(actualRole);
  if (!normalizedActual) {
    return null;
  }

  if (normalizedActual === 'admin') {
    const normalizedSimulated = normalizeValidUserRole(simulatedRole);
    return normalizedSimulated || 'admin';
  }

  return normalizedActual;
}

export function isAdminSimulationAllowed(actualRole: UserRole | unknown): boolean {
  return normalizeValidUserRole(actualRole) === 'admin';
}

export function getDefaultLandingTabForRole(
  role: UserRole | null | undefined
): 'dashboard' | 'gate-scanner' | 'welfare-approvals' {
  if (role === 'security_guard') return 'gate-scanner';
  if (role === 'associate_dean') return 'welfare-approvals';
  return 'dashboard';
}
