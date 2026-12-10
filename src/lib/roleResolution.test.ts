import assert from 'node:assert/strict';
import test from 'node:test';
import { isAuthorizedDevAdminIdentity } from './authHelpers';
import {
  getDefaultLandingTabForRole,
  isAdminSimulationAllowed,
  normalizeValidUserRole,
  resolveEffectiveRole
} from './roleResolution';

test('student account NEVER resolves to admin even when simulatedRole is admin', () => {
  assert.equal(resolveEffectiveRole('student', 'admin'), 'student');
  assert.equal(resolveEffectiveRole('student', 'hod'), 'student');
  assert.equal(resolveEffectiveRole('student', null), 'student');
  assert.equal(resolveEffectiveRole('student', undefined), 'student');

  for (const role of ['hod', 'faculty', 'lab_assistant', 'caretaker', 'security_guard', 'associate_dean'] as const) {
    assert.equal(resolveEffectiveRole(role, 'admin'), role);
  }
});

test('only actualRole === admin can activate simulatedRole', () => {
  assert.equal(resolveEffectiveRole('admin', null), 'admin');
  assert.equal(resolveEffectiveRole('admin', 'student'), 'student');
  assert.equal(resolveEffectiveRole('admin', 'faculty'), 'faculty');
  assert.equal(resolveEffectiveRole('admin', 'security_guard'), 'security_guard');
  assert.equal(resolveEffectiveRole('admin', 'invalid_role'), 'admin');

  assert.equal(isAdminSimulationAllowed('admin'), true);
  assert.equal(isAdminSimulationAllowed('student'), false);
  assert.equal(isAdminSimulationAllowed('faculty'), false);
  assert.equal(isAdminSimulationAllowed(null), false);
});

test('unknown, empty, or missing roles fail closed to null and never resolve to admin', () => {
  assert.equal(normalizeValidUserRole(null), null);
  assert.equal(normalizeValidUserRole(undefined), null);
  assert.equal(normalizeValidUserRole(''), null);
  assert.equal(normalizeValidUserRole('superadmin'), null);
  assert.equal(normalizeValidUserRole('user'), null);

  assert.equal(resolveEffectiveRole(null, 'admin'), null);
  assert.equal(resolveEffectiveRole(undefined, 'admin'), null);
  assert.equal(resolveEffectiveRole('', 'admin'), null);
  assert.equal(resolveEffectiveRole('unknown', 'admin'), null);
});

test('getDefaultLandingTabForRole returns correct landing tabs without defaulting to admin', () => {
  assert.equal(getDefaultLandingTabForRole('student'), 'dashboard');
  assert.equal(getDefaultLandingTabForRole('security_guard'), 'gate-scanner');
  assert.equal(getDefaultLandingTabForRole('associate_dean'), 'welfare-approvals');
  assert.equal(getDefaultLandingTabForRole(null), 'dashboard');
});

test('student domain accounts are never promoted via dev admin bootstrap list even with matching UID', () => {
  assert.equal(isAuthorizedDevAdminIdentity('525077@student.nitandhra.ac.in', 'startup5077'), false);
  assert.equal(isAuthorizedDevAdminIdentity('525077@student.nitandhra.ac.in', 'u-admin-1'), false);
  assert.equal(isAuthorizedDevAdminIdentity('525077@student.nitandhra.com', 'u-admin-1'), false);
  assert.equal(isAuthorizedDevAdminIdentity('student.nitandhra.ac.in@gmail.com', 'stu-uid-1'), false);
  assert.equal(isAuthorizedDevAdminIdentity('pkr02042006@gmail.com', 'u-admin-1'), true);
});
