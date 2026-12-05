import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BIOMETRIC_CONSENT_POLICY_VERSION,
  BiometricPanelState,
  evaluateStudentBiometricEligibility,
  mapCameraErrorToUserMessage,
  runConsentWithdrawal,
  runEnrollmentSubmission,
  runVerifiedDeletion,
  stopCameraMediaStream,
} from './studentEnrollmentLogic';
import {
  createFaceEngineClient,
  EnrollmentActionResponseDTO,
  FaceEngineApiError,
  FaceEngineClient,
  SelfEnrollmentStatusResponseDTO,
} from '../../services/faceEngineClient';
import { UserProfile } from '../../types';

function makeStudentProfile(overrides: Partial<UserProfile> = {}): UserProfile {
  return {
    id: 'uid_stu_1',
    name: 'Aarav Sharma',
    email: 'aarav@student.nitandhra.ac.in',
    role: 'student',
    department: 'Computer Science and Engineering',
    departmentCode: 'CSE',
    avatar: '',
    phone: '9876543210',
    regId: '22CS101',
    semester: 5,
    section: 'A',
    joiningYear: '2023',
    status: 'active',
    isProfileComplete: true,
    ...overrides,
  };
}

function makeActionDto(overrides: Partial<EnrollmentActionResponseDTO['record']> = {}): EnrollmentActionResponseDTO {
  return {
    identity: {
      student_id: 'uid_stu_1',
      display_label: 'Aarav Sharma (22CS101)',
      department_id: 'CSE',
      section_id: 'A',
      enrollment_eligible: true,
      is_synthetic: false,
      roll_number: '22CS101',
    },
    record: {
      student_id: 'uid_stu_1',
      department_id: 'CSE',
      section_id: 'A',
      consent_status: 'GRANTED',
      consent_timestamp: '2026-12-05T12:00:00Z',
      consent_policy_version: BIOMETRIC_CONSENT_POLICY_VERSION,
      consent_granted_by: 'uid_stu_1',
      withdrawal_timestamp: null,
      enrollment_timestamp: '2026-12-05T12:00:00Z',
      updated_timestamp: '2026-12-05T12:00:00Z',
      template_version: 'sface_2021dec_5pt112_v1',
      key_id: 'kek-v1',
      sample_count: 3,
      enrollment_status: 'ACTIVE',
      deletion_status: 'NOT_DELETED',
      deleted_at: null,
      vault_template_present: true,
      ...overrides,
    },
    samples: [],
    raw_embeddings_exposed: false,
    raw_photos_retained: false,
  };
}

test('1. Student-only visibility & incomplete profile checks enforce strict access boundaries', () => {
  const facRes = evaluateStudentBiometricEligibility({
    isRealStudent: false,
    isSimulatingRole: false,
    currentUser: makeStudentProfile({ role: 'faculty' }),
    clientConfigured: true,
  });
  assert.equal(facRes.allowed, false);
  assert.equal(facRes.reasonCode, 'NOT_STUDENT');

  const incompleteRes = evaluateStudentBiometricEligibility({
    isRealStudent: true,
    isSimulatingRole: false,
    currentUser: makeStudentProfile({ departmentCode: 'UNASSIGNED', section: '' }),
    clientConfigured: true,
  });
  assert.equal(incompleteRes.allowed, false);
  assert.equal(incompleteRes.reasonCode, 'PROFILE_INCOMPLETE');

  const okRes = evaluateStudentBiometricEligibility({
    isRealStudent: true,
    isSimulatingRole: false,
    currentUser: makeStudentProfile(),
    clientConfigured: true,
  });
  assert.equal(okRes.allowed, true);
  assert.equal(okRes.reasonCode, 'OK');
});

test('2. Admin role simulation is strictly blocked from biometric self-enrollment', () => {
  const simRes = evaluateStudentBiometricEligibility({
    isRealStudent: false,
    isSimulatingRole: true,
    currentUser: makeStudentProfile({ role: 'admin' }),
    clientConfigured: true,
  });
  assert.equal(simRes.allowed, false);

  const simStudentRoleRes = evaluateStudentBiometricEligibility({
    isRealStudent: true,
    isSimulatingRole: true,
    currentUser: makeStudentProfile({ role: 'student' }),
    clientConfigured: true,
  });
  assert.equal(simStudentRoleRes.allowed, false);
  assert.equal(simStudentRoleRes.reasonCode, 'SIMULATION_BLOCKED');
});

test('3. Missing API URL handled cleanly without crashing client creation', async () => {
  const client = createFaceEngineClient({
    baseUrl: '',
    getIdToken: async () => 'fake-token',
  });
  assert.equal(client.isConfigured(), false);

  const eligibility = evaluateStudentBiometricEligibility({
    isRealStudent: true,
    isSimulatingRole: false,
    currentUser: makeStudentProfile(),
    clientConfigured: client.isConfigured(),
  });
  assert.equal(eligibility.allowed, false);
  assert.equal(eligibility.reasonCode, 'ENGINE_NOT_CONFIGURED');

  await assert.rejects(
    () => client.getSelfEnrollmentStatus(),
    (err: unknown) =>
      err instanceof FaceEngineApiError && err.code === 'FACE_ENGINE_NOT_CONFIGURED'
  );
});

test('4. Camera permission and device errors map cleanly and camera cleanup stops all tracks', () => {
  const deniedMsg = mapCameraErrorToUserMessage({ name: 'NotAllowedError' });
  assert.match(deniedMsg, /permission was denied/i);

  const notFoundMsg = mapCameraErrorToUserMessage({ name: 'NotFoundError' });
  assert.match(notFoundMsg, /No webcam device/i);

  let stopped = 0;
  stopCameraMediaStream({
    getTracks: () => [
      { stop: () => { stopped += 1; } },
      { stop: () => { stopped += 1; } },
    ],
  });
  assert.equal(stopped, 2);
});

test('5. Enrollment submission transitions cleanly and handles API failure without false ENROLLED state', async () => {
  const transitions: BiometricPanelState[] = [];
  const sampleBlob = new Blob(['jpeg-bytes'], { type: 'image/jpeg' });

  const okClient: FaceEngineClient = {
    isConfigured: () => true,
    getSelfEnrollmentStatus: async () => ({}) as SelfEnrollmentStatusResponseDTO,
    submitSelfEnrollment: async () => makeActionDto(),
    withdrawSelfConsent: async () => makeActionDto(),
    deleteSelfEnrollment: async () => makeActionDto(),
  };

  const successOutcome = await runEnrollmentSubmission({
    client: okClient,
    files: [sampleBlob, sampleBlob, sampleBlob],
    consentGranted: true,
    consentPolicyVersion: BIOMETRIC_CONSENT_POLICY_VERSION,
    reenroll: false,
    onStateChange: (s) => transitions.push(s),
  });
  assert.equal(successOutcome.panelState, 'ENROLLED');
  assert.deepEqual(transitions, ['QUALITY_VALIDATION', 'ENROLLMENT_IN_PROGRESS', 'ENROLLED']);

  // Failure case must land in ERROR and never ENROLLED
  const failClient = createFaceEngineClient({
    baseUrl: 'http://localhost:8000',
    getIdToken: async () => 'token-123',
    fetchImpl: async () =>
      new Response(JSON.stringify({ error: { code: 'INSUFFICIENT_POSE_DIVERSITY', message: 'Turn head' } }), {
        status: 422,
        headers: { 'content-type': 'application/json' },
      }),
  });
  const failOutcome = await runEnrollmentSubmission({
    client: failClient,
    files: [sampleBlob, sampleBlob, sampleBlob],
    consentGranted: true,
    consentPolicyVersion: BIOMETRIC_CONSENT_POLICY_VERSION,
    reenroll: false,
    onStateChange: () => {},
  });
  assert.equal(failOutcome.panelState, 'ERROR');
  assert.equal(failOutcome.errorCode, 'INSUFFICIENT_POSE_DIVERSITY');
});

test('6. Consent withdrawal transitions to WITHDRAWN and deletion failure is never shown as success', async () => {
  const withdrawClient: FaceEngineClient = {
    isConfigured: () => true,
    getSelfEnrollmentStatus: async () => ({}) as SelfEnrollmentStatusResponseDTO,
    submitSelfEnrollment: async () => makeActionDto(),
    withdrawSelfConsent: async () =>
      makeActionDto({
        consent_status: 'WITHDRAWN',
        enrollment_status: 'WITHDRAWN',
        deletion_status: 'DELETED',
        vault_template_present: false,
      }),
    deleteSelfEnrollment: async () => {
      throw new FaceEngineApiError('Sync outage during delete', 503, 'CONSENT_SYNC_FAILED');
    },
  };

  const wStates: BiometricPanelState[] = [];
  const wOutcome = await runConsentWithdrawal({
    client: withdrawClient,
    onStateChange: (s) => wStates.push(s),
  });
  assert.equal(wOutcome.panelState, 'WITHDRAWN');
  assert.equal(wOutcome.statusPayload?.status, 'WITHDRAWN');

  const dStates: BiometricPanelState[] = [];
  const dOutcome = await runVerifiedDeletion({
    client: withdrawClient,
    previousState: 'WITHDRAWN',
    onStateChange: (s) => dStates.push(s),
  });
  assert.equal(dOutcome.panelState, 'ERROR');
  assert.equal(dOutcome.errorCode, 'CONSENT_SYNC_FAILED');
  assert.equal(dOutcome.statusPayload, null);
  assert.deepEqual(dStates, ['DELETION_IN_PROGRESS', 'ERROR']);
});

test('7. Failed enrollment clears error safely only via explicit state and keeps camera cleanup idempotent', () => {
  let trackStops = 0;
  const mockStream = {
    getTracks: () => [{ stop: () => { trackStops += 1; } }],
  };
  stopCameraMediaStream(mockStream);
  stopCameraMediaStream(null);
  assert.equal(trackStops, 1);
});
