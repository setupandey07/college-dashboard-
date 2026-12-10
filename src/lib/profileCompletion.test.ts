import assert from 'node:assert/strict';
import test from 'node:test';
import {
  evaluateStudentProfileCompletion,
  normalizeLegacyProfileFields,
} from './profileCompletion';
import {
  ACADEMIC_SECTIONS,
  formatAcademicSectionLabel,
  isValidAcademicSection,
  normalizeValidAcademicSection,
  toAcademicSectionLabelIfValid,
} from './academicConstants';

test('normalizeLegacyProfileFields maps legacy department/branch and string semester cleanly', () => {
  const fromBranch = normalizeLegacyProfileFields({
    branch: 'ece',
    semester: '5th Semester',
    section: '  Section A  ',
    contactPhone: '9876543210',
  });

  assert.equal(fromBranch.departmentCode, 'ECE');
  assert.equal(fromBranch.department, 'ece');
  assert.equal(fromBranch.semester, 5);
  assert.equal(fromBranch.section, 'Section A');
  assert.equal(fromBranch.phone, '9876543210');

  const fromFullDeptName = normalizeLegacyProfileFields({
    department: 'Computer Science & Engineering',
    semester: 4,
    section: 'B',
    phone: '9123456780',
  });
  assert.equal(fromFullDeptName.departmentCode, 'CSE');
  assert.equal(fromFullDeptName.department, 'Computer Science & Engineering');
  assert.equal(fromFullDeptName.semester, 4);
  assert.equal(fromFullDeptName.section, 'B');
});

test('evaluateStudentProfileCompletion treats core fields or profileCompleted=true as complete and flags backfill', () => {
  const fromCoreFieldsOnly = evaluateStudentProfileCompletion({
    departmentCode: 'EEE',
    semester: 3,
    section: 'B',
    phone: '7856020961',
  });

  assert.equal(fromCoreFieldsOnly.isComplete, true);
  assert.equal(fromCoreFieldsOnly.hasCoreStudentFields, true);
  assert.equal(fromCoreFieldsOnly.shouldPersistFlag, true);

  const alreadyFlagged = evaluateStudentProfileCompletion({
    profileCompleted: true,
    isProfileComplete: true,
    departmentCode: 'CSE',
    semester: 6,
    section: 'A',
    phone: '9876543210',
  });
  assert.equal(alreadyFlagged.isComplete, true);
  assert.equal(alreadyFlagged.shouldPersistFlag, false);

  const explicitProfileCompletedWithoutLegacyFlag = evaluateStudentProfileCompletion({
    profileCompleted: true,
    department: 'MECH',
  });
  assert.equal(explicitProfileCompletedWithoutLegacyFlag.isComplete, true);
  assert.equal(explicitProfileCompletedWithoutLegacyFlag.shouldPersistFlag, true);
});

test('evaluateStudentProfileCompletion handles incomplete/newly provisioned docs and local backup flag safely', () => {
  const partialMissingSection = evaluateStudentProfileCompletion({
    departmentCode: 'CSE',
    semester: 3,
    phone: '9876543210',
  });
  assert.equal(partialMissingSection.hasCoreStudentFields, false);
  assert.equal(partialMissingSection.isComplete, false);

  const partialWithLocalBackup = evaluateStudentProfileCompletion(
    {
      departmentCode: 'CSE',
      semester: 3,
      phone: '9876543210',
    },
    { localBackupCompleted: true }
  );
  assert.equal(partialWithLocalBackup.isComplete, true);

  const newlyProvisionedNeverAutoComplete = evaluateStudentProfileCompletion(
    {
      departmentCode: 'CSE',
      semester: 3,
      section: 'A',
      phone: '9876543210',
      profileCompleted: true,
    },
    { isNewlyProvisioned: true }
  );
  assert.equal(newlyProvisionedNeverAutoComplete.isComplete, false);
});

test('ACADEMIC_SECTIONS strictly permits A and B and rejects C, D, or arbitrary sections', () => {
  assert.deepEqual([...ACADEMIC_SECTIONS], ['A', 'B']);
  assert.equal(normalizeValidAcademicSection('A'), 'A');
  assert.equal(normalizeValidAcademicSection('  section b '), 'B');
  assert.equal(normalizeValidAcademicSection('Sec. A'), 'A');
  assert.equal(normalizeValidAcademicSection('Section C'), null);
  assert.equal(normalizeValidAcademicSection('C'), null);
  assert.equal(normalizeValidAcademicSection('D'), null);
  assert.equal(normalizeValidAcademicSection(''), null);

  assert.equal(isValidAcademicSection('Section A'), true);
  assert.equal(isValidAcademicSection('Section B'), true);
  assert.equal(isValidAcademicSection('Section C'), false);
  assert.equal(toAcademicSectionLabelIfValid('b'), 'Section B');
  assert.equal(toAcademicSectionLabelIfValid('Section C'), null);
  assert.equal(formatAcademicSectionLabel('A'), 'Section A');

  // Legacy unflagged student doc with 'Section C' must fail core section check safely
  const legacySectionC = evaluateStudentProfileCompletion({
    departmentCode: 'CSE',
    semester: 3,
    section: 'Section C',
    phone: '9876543210',
  });
  assert.equal(legacySectionC.normalized.section, 'Section C');
  assert.equal(legacySectionC.hasCoreStudentFields, false);
  assert.equal(legacySectionC.isComplete, false);
});
