import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatRoleLabel,
  getSafeInitials,
  normalizeUserRecord,
  safeYearNumberFromAcademicYear
} from './userNormalization';
import { resolveEffectiveRole } from './roleResolution';

test('normalizeUserRecord safely repairs missing role, name, and non-string fields', () => {
  const repaired = normalizeUserRecord('u-broken-1', {
    email: '525099@student.nitandhra.ac.in',
    semester: '5',
    currentAcademicYear: 2026,
    name: null,
    role: undefined
  });

  assert.equal(repaired.id, 'u-broken-1');
  assert.equal(repaired.role, 'student');
  assert.equal(repaired.name, '525099');
  assert.equal(repaired.departmentCode, 'UNASSIGNED');
  assert.equal(repaired.status, 'active');
  assert.equal(repaired.semester, 5);
  assert.equal(repaired.currentAcademicYear, '2026');
});

test('normalizeUserRecord handles empty doc and normalizes valid role casing', () => {
  const emptyDoc = normalizeUserRecord('u-empty', undefined);
  assert.equal(emptyDoc.id, 'u-empty');
  assert.equal(emptyDoc.role, 'student');
  assert.equal(emptyDoc.name, 'Institutional Member');
  assert.equal(emptyDoc.status, 'active');

  const staffDoc = normalizeUserRecord('u-fac-1', {
    displayName: 'Dr. Anand Kumar',
    email: 'anand@nitandhra.ac.in',
    role: 'Faculty',
    branchCode: 'cse',
    status: 'inactive'
  });
  assert.equal(staffDoc.role, 'faculty');
  assert.equal(staffDoc.name, 'Dr. Anand Kumar');
  assert.equal(staffDoc.departmentCode, 'CSE');
  assert.equal(staffDoc.status, 'inactive');
});

test('formatRoleLabel never throws on undefined or non-string roles', () => {
  assert.equal(formatRoleLabel('lab_assistant'), 'lab assistant');
  assert.equal(formatRoleLabel('security_guard'), 'security guard');
  assert.equal(formatRoleLabel(undefined), 'member');
  assert.equal(formatRoleLabel(null), 'member');
  assert.equal(formatRoleLabel(123), 'member');
  assert.equal(formatRoleLabel('   '), 'member');
});

test('getSafeInitials handles honorifics, double spaces, single chars, and nullish values', () => {
  assert.equal(getSafeInitials('Dr. Priya   Reddy'), 'PR');
  assert.equal(getSafeInitials('Prof. Rakesh Sharma'), 'RS');
  assert.equal(getSafeInitials('A'), 'A');
  assert.equal(getSafeInitials('   '), 'U');
  assert.equal(getSafeInitials(undefined), 'U');
  assert.equal(getSafeInitials(null), 'U');
});

test('safeYearNumberFromAcademicYear handles numbers, strings, and semesters safely', () => {
  assert.equal(safeYearNumberFromAcademicYear(undefined, 5), 3);
  assert.equal(safeYearNumberFromAcademicYear(2, 0), 2);
  assert.equal(safeYearNumberFromAcademicYear('3rd Year', undefined), 3);
  assert.equal(safeYearNumberFromAcademicYear(2026, undefined), 1);
  assert.equal(safeYearNumberFromAcademicYear(null, null), 1);
});

test('Admin switching to Student role resolves cleanly while Student cannot escalate', () => {
  assert.equal(resolveEffectiveRole('admin', 'student'), 'student');
  assert.equal(resolveEffectiveRole('student', 'admin'), 'student');
});
