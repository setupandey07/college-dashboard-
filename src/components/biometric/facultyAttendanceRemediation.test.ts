import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ActiveRequestTracker,
  buildAttendanceAnalysisSessionKey,
  evaluateFacultyBiometricAccess,
  invalidateActiveRequest,
  reconcileFaceAnalysisWithRoster,
  runGuardedPhotoAnalysis,
  runGuardedRosterReadiness,
} from './facultyAttendanceLogic';
import {
  AttendanceDetectedFaceDTO,
  AttendancePhotoAnalyzeResponseDTO,
  AttendanceRosterReadinessResponseDTO,
  AttendanceRosterStudentDTO,
  createFaceEngineClient,
  FaceEngineApiError,
} from '../../services/faceEngineClient';
import { StudentAttendanceStatus, Subject, UserProfile } from '../../types';

const VALID_IMAGE_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';

const VALID_IMAGE_DATA_URL_2 =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR42mP8/5+hngEIGRgAAK0ECf5h2S2QAAAAAElFTkSuQmCC';

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeFacultyProfile(overrides: Partial<UserProfile> = {}): UserProfile {
  return {
    id: 'uid_fac_cse_a',
    name: 'Dr. Meera Rao',
    email: 'meera.rao@academiccore.edu',
    role: 'faculty',
    department: 'Computer Science and Engineering',
    departmentCode: 'CSE',
    avatar: '',
    phone: '9876543210',
    regId: 'FAC-CSE-01',
    assignedSubjectIds: ['sub_cs501'],
    teachingAssignments: [
      {
        subjectId: 'sub_cs501',
        subjectCode: 'CS501',
        subjectName: 'Distributed Systems',
        departmentCode: 'CSE',
        semester: 5,
        academicYear: '3rd Year',
        section: 'Section A',
      },
    ],
    joiningYear: '2020',
    status: 'active',
    ...overrides,
  };
}

function makeSubjectList(): Subject[] {
  return [
    {
      id: 'sub_cs501',
      code: 'CS501',
      name: 'Distributed Systems',
      department: 'Computer Science and Engineering',
      departmentCode: 'CSE',
      semester: 5,
      year: 3,
      section: 'Section A',
      credits: 4,
      type: 'theory',
      facultyId: 'uid_fac_cse_a',
      facultyName: 'Dr. Meera Rao',
      totalHoursPlanned: 45,
      hoursConducted: 12,
      units: [],
      status: 'on_track',
      sectionFaculty: {
        A: { facultyId: 'uid_fac_cse_a', facultyName: 'Dr. Meera Rao' },
      },
    },
  ];
}

function makeRoster(overrides?: StudentAttendanceStatus[]): StudentAttendanceStatus[] {
  return (
    overrides || [
      { studentId: 'uid_stu_1', studentName: 'Aarav Sharma', usn: '22CS101', status: 'absent' },
      { studentId: 'uid_stu_2', studentName: 'Diya Verma', usn: '22CS102', status: 'absent' },
    ]
  );
}

function makeFaceDto(overrides: Partial<AttendanceDetectedFaceDTO> = {}): AttendanceDetectedFaceDTO {
  return {
    face_index: 0,
    bbox: { x: 20, y: 20, w: 120, h: 120 },
    detector_score: 0.98,
    primary_tile_id: 'tile_0',
    source_tile_ids: ['tile_0'],
    suppressed_duplicates: 0,
    quality: {
      category: 'USABLE',
      bbox_width: 120,
      bbox_height: 120,
      min_side_px: 120,
      blur_score: 140,
      brightness_mean: 125,
      landmarks_valid: true,
      crop_within_bounds: true,
      alignment_success: true,
      reasons: [],
      guarantees_recognition_accuracy: false,
    },
    match_status: 'MATCHED',
    candidate_student_id: 'uid_stu_1',
    candidate_student_doc_id: 'st_doc_1',
    candidate_roll_number: '22CS101',
    candidate_display_label: 'Aarav Sharma (22CS101)',
    similarity_score: 0.84,
    is_calibrated_probability: false,
    duplicate_conflict: false,
    match_reason: 'Top candidate exceeded threshold_high and margin_min.',
    candidates: [{ student_id: 'uid_stu_1', label: 'Aarav Sharma (22CS101)', similarity: 0.84 }],
    ...overrides,
  };
}

function makeRosterStudentDto(
  overrides: Partial<AttendanceRosterStudentDTO> = {}
): AttendanceRosterStudentDTO {
  return {
    student_id: 'uid_stu_1',
    student_doc_id: 'st_doc_1',
    roll_number: '22CS101',
    display_label: 'Aarav Sharma (22CS101)',
    department_id: 'CSE',
    section_id: 'A',
    semester: 5,
    biometric_status: 'ENROLLED_CONSENTED',
    consent_status: 'GRANTED',
    eligible_for_matching: true,
    ...overrides,
  };
}

function makeAnalysisDto(
  overrides: Partial<AttendancePhotoAnalyzeResponseDTO> = {}
): AttendancePhotoAnalyzeResponseDTO {
  return {
    processing_id: 'grp_remediation_001',
    subject_id: 'sub_cs501',
    subject_code: 'CS501',
    subject_name: 'Distributed Systems',
    department_id: 'CSE',
    section_id: 'A',
    semester: 5,
    image_width: 640,
    image_height: 480,
    working_width: 640,
    working_height: 480,
    was_resized: false,
    tiling_enabled: true,
    tile_count: 1,
    total_detected_faces: 1,
    unique_detected_faces: 1,
    duplicate_detections_removed: 0,
    enrolled_roster_count: 2,
    roster_summary: {
      total_students: 2,
      enrolled_consented_count: 2,
      not_enrolled_count: 0,
      withdrawn_count: 0,
    },
    matched_student_ids: ['uid_stu_1'],
    roster: [
      makeRosterStudentDto({ student_id: 'uid_stu_1', roll_number: '22CS101' }),
      makeRosterStudentDto({
        student_id: 'uid_stu_2',
        student_doc_id: 'st_doc_2',
        roll_number: '22CS102',
        display_label: 'Diya Verma (22CS102)',
      }),
    ],
    faces: [makeFaceDto()],
    thresholds: {
      high: 0.62,
      low: 0.45,
      margin_min: 0.08,
      is_calibrated_probability: false,
    },
    stage_timings_ms: { total: 42 },
    processing_ms: 42,
    raw_vectors_exposed: false,
    attendance_marked: false,
    raw_photos_retained: false,
    ...overrides,
  };
}

function makeReadinessDto(
  overrides: Partial<AttendanceRosterReadinessResponseDTO> = {}
): AttendanceRosterReadinessResponseDTO {
  return {
    subject_id: 'sub_cs501',
    subject_code: 'CS501',
    subject_name: 'Distributed Systems',
    department_id: 'CSE',
    section_id: 'A',
    semester: 5,
    roster_summary: {
      total_students: 2,
      enrolled_consented_count: 2,
      not_enrolled_count: 0,
      withdrawn_count: 0,
    },
    students: [
      makeRosterStudentDto({ student_id: 'uid_stu_1', roll_number: '22CS101' }),
      makeRosterStudentDto({
        student_id: 'uid_stu_2',
        student_doc_id: 'st_doc_2',
        roll_number: '22CS102',
        display_label: 'Diya Verma (22CS102)',
      }),
    ],
    raw_vectors_exposed: false,
    attendance_marked: false,
    raw_photos_retained: false,
    ...overrides,
  };
}

// ============================================================================
// PART C — UID / USN IDENTITY SECURITY REMEDIATION TESTS
// ============================================================================

test('UID/USN Test 1: correct UID match with matching USN succeeds cleanly', () => {
  const result = reconcileFaceAnalysisWithRoster({
    roster: makeRoster(),
    analysis: makeAnalysisDto({
      faces: [
        makeFaceDto({
          candidate_student_id: 'uid_stu_1',
          candidate_student_doc_id: 'st_doc_1',
          candidate_roll_number: '22CS101',
        }),
      ],
    }),
    applySafeSuggestions: true,
  });

  assert.deepEqual(result.matchedStudentIds, ['uid_stu_1']);
  assert.deepEqual(result.rejectedOutOfRosterIds, []);
  assert.equal(result.matchesByStudentId['uid_stu_1'].decision, 'MATCHED_SAFE');
  assert.equal(result.updatedRoster[0].status, 'present');
  assert.equal(result.updatedRoster[1].status, 'absent');
});

test('UID/USN Test 2: unknown non-empty UID NEVER falls back to matching USN', () => {
  const result = reconcileFaceAnalysisWithRoster({
    roster: makeRoster(),
    analysis: makeAnalysisDto({
      faces: [
        makeFaceDto({
          candidate_student_id: 'uid_unknown_intruder',
          candidate_student_doc_id: 'st_doc_1',
          candidate_roll_number: '22CS101', // Matches Aarav Sharma's USN, MUST NOT resolve!
        }),
      ],
    }),
    applySafeSuggestions: true,
  });

  assert.deepEqual(result.matchedStudentIds, []);
  assert.deepEqual(result.rejectedOutOfRosterIds, ['uid_unknown_intruder']);
  assert.equal(result.updatedRoster[0].status, 'absent');
  assert.equal(result.updatedRoster[1].status, 'absent');
});

test('UID/USN Test 3: conflicting UID and USN on same face is strictly rejected', () => {
  const result = reconcileFaceAnalysisWithRoster({
    roster: makeRoster(),
    analysis: makeAnalysisDto({
      faces: [
        makeFaceDto({
          candidate_student_id: 'uid_stu_1', // Belongs to 22CS101
          candidate_student_doc_id: null,
          candidate_roll_number: '22CS102', // Conflicts with Diya Verma's USN
        }),
      ],
    }),
    applySafeSuggestions: true,
  });

  assert.deepEqual(result.matchedStudentIds, []);
  assert.deepEqual(result.rejectedOutOfRosterIds, ['uid_stu_1']);
  assert.equal(result.updatedRoster[0].status, 'absent');
  assert.equal(result.updatedRoster[1].status, 'absent');
});

test('UID/USN Test 4: duplicate studentId entries in local roster reject UID match safely', () => {
  const duplicatedRoster: StudentAttendanceStatus[] = [
    { studentId: 'uid_stu_1', studentName: 'Aarav Sharma', usn: '22CS101', status: 'absent' },
    { studentId: 'uid_stu_1', studentName: 'Aarav Duplicate', usn: '22CS101', status: 'absent' },
    { studentId: 'uid_stu_2', studentName: 'Diya Verma', usn: '22CS102', status: 'absent' },
  ];

  const result = reconcileFaceAnalysisWithRoster({
    roster: duplicatedRoster,
    analysis: makeAnalysisDto({
      faces: [
        makeFaceDto({
          candidate_student_id: 'uid_stu_1',
          candidate_roll_number: '22CS101',
        }),
      ],
    }),
    applySafeSuggestions: true,
  });

  assert.deepEqual(result.matchedStudentIds, []);
  assert.deepEqual(result.duplicateRosterIds, ['uid_stu_1']);
  assert.equal(result.matchesByStudentId['uid_stu_1'].decision, 'BLOCKED_DUPLICATE_ROSTER_ID');
  assert.equal(result.updatedRoster[0].status, 'absent');
  assert.equal(result.updatedRoster[1].status, 'absent');
});

test('UID/USN Test 5: missing candidate UID and docId with unique permitted USN resolves safely', () => {
  const result = reconcileFaceAnalysisWithRoster({
    roster: makeRoster(),
    analysis: makeAnalysisDto({
      faces: [
        makeFaceDto({
          candidate_student_id: null,
          candidate_student_doc_id: null,
          candidate_roll_number: '22CS101',
        }),
      ],
    }),
    applySafeSuggestions: true,
  });

  assert.deepEqual(result.matchedStudentIds, ['uid_stu_1']);
  assert.equal(result.matchesByStudentId['uid_stu_1'].decision, 'MATCHED_SAFE');
  assert.equal(result.updatedRoster[0].status, 'present');
});

test('UID/USN Test 6: consent record cannot be borrowed from another UID sharing a USN', () => {
  // Backend face returns uid_stu_other (consented in backend DTO) alongside Aarav's USN 22CS101,
  // while Aarav (uid_stu_1) has WITHDRAWN consent in backend roster.
  const result = reconcileFaceAnalysisWithRoster({
    roster: makeRoster(),
    analysis: makeAnalysisDto({
      roster: [
        makeRosterStudentDto({
          student_id: 'uid_stu_1',
          roll_number: '22CS101',
          biometric_status: 'WITHDRAWN',
          consent_status: 'WITHDRAWN',
          eligible_for_matching: false,
        }),
        makeRosterStudentDto({
          student_id: 'uid_stu_other',
          student_doc_id: 'st_doc_other',
          roll_number: '22CS101',
          biometric_status: 'ENROLLED_CONSENTED',
          consent_status: 'GRANTED',
          eligible_for_matching: true,
        }),
      ],
      faces: [
        makeFaceDto({
          candidate_student_id: 'uid_stu_other',
          candidate_student_doc_id: null,
          candidate_roll_number: '22CS101',
        }),
      ],
    }),
    applySafeSuggestions: true,
  });

  assert.deepEqual(result.matchedStudentIds, []);
  assert.deepEqual(result.rejectedOutOfRosterIds, ['uid_stu_other']);
  assert.equal(result.updatedRoster[0].status, 'absent');

  // Even when a non-empty unknown docId accompanies USN, USN fallback is not allowed
  const withDocId = reconcileFaceAnalysisWithRoster({
    roster: makeRoster(),
    analysis: makeAnalysisDto({
      roster: [
        makeRosterStudentDto({
          student_id: 'uid_stu_1',
          roll_number: '22CS101',
          biometric_status: 'WITHDRAWN',
          consent_status: 'WITHDRAWN',
          eligible_for_matching: false,
        }),
      ],
      faces: [
        makeFaceDto({
          candidate_student_id: null,
          candidate_student_doc_id: 'doc_other_student',
          candidate_roll_number: '22CS101',
        }),
      ],
    }),
    applySafeSuggestions: true,
  });

  assert.deepEqual(withDocId.matchedStudentIds, []);
  assert.deepEqual(withDocId.rejectedOutOfRosterIds, ['doc_other_student']);
});

// ============================================================================
// PART A & PART B — CONCURRENCY, ABORT & STALE LOADING REMEDIATION TESTS
// ============================================================================

test('Concurrency Test 1: switching session key aborts old photo analysis, clears loading, and ignores late result', async () => {
  const keyA = buildAttendanceAnalysisSessionKey({
    subjectId: 'sub_cs501',
    section: 'Section A',
    date: '2026-08-18',
    classPhoto: VALID_IMAGE_DATA_URL,
  });
  const keyB = buildAttendanceAnalysisSessionKey({
    subjectId: 'sub_cs501',
    section: 'Section B',
    date: '2026-08-18',
    classPhoto: VALID_IMAGE_DATA_URL,
  });

  let currentKey = keyA;
  const trackerRef: { current: ActiveRequestTracker | null } = { current: null };
  const nextIdRef = { current: 0 };
  const loadingHistory: boolean[] = [];
  let isAnalyzing = false;
  let capturedSignal: AbortSignal | undefined;
  const deferredA = createDeferred<AttendancePhotoAnalyzeResponseDTO>();

  const pending = runGuardedPhotoAnalysis({
    client: {
      analyzeAttendanceGroupPhoto: async (req) => {
        capturedSignal = req.signal;
        return deferredA.promise;
      },
    },
    roster: makeRoster(),
    photoDataUrl: VALID_IMAGE_DATA_URL,
    departmentId: 'CSE',
    sectionId: 'Section A',
    subjectId: 'sub_cs501',
    expectedSessionKey: keyA,
    getCurrentSessionKey: () => currentKey,
    isMounted: () => true,
    requestTrackerRef: trackerRef,
    nextRequestIdRef: nextIdRef,
    onLoadingChange: (loading) => {
      isAnalyzing = loading;
      loadingHistory.push(loading);
    },
  });

  assert.equal(isAnalyzing, true);
  assert.ok(capturedSignal);
  assert.equal(capturedSignal.aborted, false);

  // User changes section while Request A is in flight (mirroring useEffect on sessionKey change)
  currentKey = keyB;
  invalidateActiveRequest(trackerRef);
  isAnalyzing = false;

  assert.equal(capturedSignal.aborted, true);
  assert.equal(isAnalyzing, false);

  // Late response from A arrives after session changed
  deferredA.resolve(makeAnalysisDto());
  const outcomeA = await pending;

  assert.equal(outcomeA.status, 'STALE_IGNORED');
  assert.equal(isAnalyzing, false);
  assert.deepEqual(loadingHistory, [true]);
});

test('Concurrency Test 2: overlapping Request A -> Request B keeps loading true until B finishes', async () => {
  const keyA = buildAttendanceAnalysisSessionKey({
    subjectId: 'sub_cs501',
    section: 'Section A',
    date: '2026-08-18',
    classPhoto: VALID_IMAGE_DATA_URL,
  });
  const keyB = buildAttendanceAnalysisSessionKey({
    subjectId: 'sub_cs501',
    section: 'Section A',
    date: '2026-08-18',
    classPhoto: VALID_IMAGE_DATA_URL_2,
  });

  let currentKey = keyA;
  const trackerRef: { current: ActiveRequestTracker | null } = { current: null };
  const nextIdRef = { current: 0 };
  let isAnalyzing = false;
  const loadingEvents: string[] = [];
  const signals: AbortSignal[] = [];
  const deferredA = createDeferred<AttendancePhotoAnalyzeResponseDTO>();
  const deferredB = createDeferred<AttendancePhotoAnalyzeResponseDTO>();
  let callIndex = 0;

  const client = {
    analyzeAttendanceGroupPhoto: async (req: { signal?: AbortSignal }) => {
      if (req.signal) signals.push(req.signal);
      callIndex += 1;
      return callIndex === 1 ? deferredA.promise : deferredB.promise;
    },
  };

  const promiseA = runGuardedPhotoAnalysis({
    client,
    roster: makeRoster(),
    photoDataUrl: VALID_IMAGE_DATA_URL,
    departmentId: 'CSE',
    sectionId: 'A',
    subjectId: 'sub_cs501',
    expectedSessionKey: keyA,
    getCurrentSessionKey: () => currentKey,
    isMounted: () => true,
    requestTrackerRef: trackerRef,
    nextRequestIdRef: nextIdRef,
    onLoadingChange: (loading) => {
      isAnalyzing = loading;
      loadingEvents.push(loading ? 'start' : 'stop');
    },
  });

  assert.equal(isAnalyzing, true);
  assert.equal(trackerRef.current?.requestId, 1);

  // Switch photo and immediately start Request B before A settles
  currentKey = keyB;
  invalidateActiveRequest(trackerRef);
  isAnalyzing = false;

  const promiseB = runGuardedPhotoAnalysis({
    client,
    roster: makeRoster(),
    photoDataUrl: VALID_IMAGE_DATA_URL_2,
    departmentId: 'CSE',
    sectionId: 'A',
    subjectId: 'sub_cs501',
    expectedSessionKey: keyB,
    getCurrentSessionKey: () => currentKey,
    isMounted: () => true,
    requestTrackerRef: trackerRef,
    nextRequestIdRef: nextIdRef,
    onLoadingChange: (loading) => {
      isAnalyzing = loading;
      loadingEvents.push(loading ? 'start' : 'stop');
    },
  });

  assert.equal(signals[0].aborted, true, 'Request A AbortSignal must be aborted');
  assert.equal(signals[1].aborted, false, 'Request B AbortSignal must stay active');
  assert.equal(trackerRef.current?.requestId, 2);
  assert.equal(isAnalyzing, true);

  // Request A resolves late (even with a non-abort payload): MUST NOT clear Request B loading!
  deferredA.resolve(makeAnalysisDto({ processing_id: 'late_A' }));
  const outcomeA = await promiseA;
  assert.equal(outcomeA.status, 'STALE_IGNORED');
  assert.equal(isAnalyzing, true, 'Late Request A completion must never clear Request B loading state');
  assert.equal(trackerRef.current?.requestId, 2);

  // Now Request B completes normally
  deferredB.resolve(makeAnalysisDto({ processing_id: 'fresh_B' }));
  const outcomeB = await promiseB;
  assert.equal(outcomeB.status, 'COMPLETED');
  if (outcomeB.status === 'COMPLETED') {
    assert.equal(outcomeB.analysis.processing_id, 'fresh_B');
  }
  assert.equal(isAnalyzing, false);
  assert.equal(trackerRef.current, null);
  assert.deepEqual(loadingEvents, ['start', 'start', 'stop']);
});

test('Concurrency Test 3: unmounting during in-flight photo analysis aborts request and suppresses callbacks', async () => {
  const sessionKey = buildAttendanceAnalysisSessionKey({
    subjectId: 'sub_cs501',
    section: 'Section A',
    date: '2026-08-18',
    classPhoto: VALID_IMAGE_DATA_URL,
  });
  let mounted = true;
  const trackerRef: { current: ActiveRequestTracker | null } = { current: null };
  const nextIdRef = { current: 0 };
  const loadingCalls: boolean[] = [];
  let capturedSignal: AbortSignal | undefined;
  const deferred = createDeferred<AttendancePhotoAnalyzeResponseDTO>();

  const pending = runGuardedPhotoAnalysis({
    client: {
      analyzeAttendanceGroupPhoto: async (req) => {
        capturedSignal = req.signal;
        return deferred.promise;
      },
    },
    roster: makeRoster(),
    photoDataUrl: VALID_IMAGE_DATA_URL,
    departmentId: 'CSE',
    sectionId: 'A',
    subjectId: 'sub_cs501',
    expectedSessionKey: sessionKey,
    getCurrentSessionKey: () => sessionKey,
    isMounted: () => mounted,
    requestTrackerRef: trackerRef,
    nextRequestIdRef: nextIdRef,
    onLoadingChange: (loading) => {
      loadingCalls.push(loading);
    },
  });

  // Component unmounts
  mounted = false;
  invalidateActiveRequest(trackerRef);

  assert.equal(capturedSignal?.aborted, true);
  assert.equal(trackerRef.current, null);

  deferred.reject(new FaceEngineApiError('Face Recognition request was cancelled.', 0, 'REQUEST_CANCELLED'));
  const outcome = await pending;

  assert.equal(outcome.status, 'STALE_IGNORED');
  assert.deepEqual(loadingCalls, [true], 'Must not emit state updates after unmount');
});

test('Concurrency Test 4: switching readiness scope aborts stale request and leaves latest scope clean', async () => {
  let currentScope = 'sub_cs501|A|CSE';
  const trackerRef: { current: ActiveRequestTracker | null } = { current: null };
  const nextIdRef = { current: 0 };
  let isLoadingReadiness = false;
  const deferredA = createDeferred<AttendanceRosterReadinessResponseDTO>();
  const deferredB = createDeferred<AttendanceRosterReadinessResponseDTO>();
  const signals: AbortSignal[] = [];
  let callIndex = 0;

  const client = {
    getAttendanceRosterReadiness: async (req: { signal?: AbortSignal }) => {
      if (req.signal) signals.push(req.signal);
      callIndex += 1;
      return callIndex === 1 ? deferredA.promise : deferredB.promise;
    },
  };

  const promiseA = runGuardedRosterReadiness({
    client,
    departmentId: 'CSE',
    sectionId: 'Section A',
    subjectId: 'sub_cs501',
    expectedScopeKey: 'sub_cs501|A|CSE',
    getCurrentScopeKey: () => currentScope,
    isMounted: () => true,
    requestTrackerRef: trackerRef,
    nextRequestIdRef: nextIdRef,
    onLoadingChange: (loading) => {
      isLoadingReadiness = loading;
    },
  });

  assert.equal(isLoadingReadiness, true);

  currentScope = 'sub_cs501|B|CSE';
  const promiseB = runGuardedRosterReadiness({
    client,
    departmentId: 'CSE',
    sectionId: 'Section B',
    subjectId: 'sub_cs501',
    expectedScopeKey: 'sub_cs501|B|CSE',
    getCurrentScopeKey: () => currentScope,
    isMounted: () => true,
    requestTrackerRef: trackerRef,
    nextRequestIdRef: nextIdRef,
    onLoadingChange: (loading) => {
      isLoadingReadiness = loading;
    },
  });

  assert.equal(signals[0].aborted, true);
  assert.equal(signals[1].aborted, false);
  assert.equal(isLoadingReadiness, true);

  deferredA.resolve(makeReadinessDto({ section_id: 'A' }));
  const outcomeA = await promiseA;
  assert.equal(outcomeA.status, 'STALE_IGNORED');
  assert.equal(isLoadingReadiness, true);

  deferredB.resolve(makeReadinessDto({ section_id: 'B' }));
  const outcomeB = await promiseB;
  assert.equal(outcomeB.status, 'COMPLETED');
  if (outcomeB.status === 'COMPLETED') {
    assert.equal(outcomeB.readiness.section_id, 'B');
  }
  assert.equal(isLoadingReadiness, false);
});

test('Concurrency Test 5: switching from pending readiness request to unauthorized scope clears loading without getting stuck', async () => {
  let currentScope = 'sub_cs501|A|CSE';
  const trackerRef: { current: ActiveRequestTracker | null } = { current: null };
  const nextIdRef = { current: 0 };
  let isLoadingReadiness = false;
  let capturedSignal: AbortSignal | undefined;
  const deferred = createDeferred<AttendanceRosterReadinessResponseDTO>();

  const promiseA = runGuardedRosterReadiness({
    client: {
      getAttendanceRosterReadiness: async (req) => {
        capturedSignal = req.signal;
        return deferred.promise;
      },
    },
    departmentId: 'CSE',
    sectionId: 'Section A',
    subjectId: 'sub_cs501',
    expectedScopeKey: currentScope,
    getCurrentScopeKey: () => currentScope,
    isMounted: () => true,
    requestTrackerRef: trackerRef,
    nextRequestIdRef: nextIdRef,
    onLoadingChange: (loading) => {
      isLoadingReadiness = loading;
    },
  });

  assert.equal(isLoadingReadiness, true);

  // User selects unauthorized Section B -> access.canReadRoster becomes false
  const accessUnauthorized = evaluateFacultyBiometricAccess({
    currentUser: makeFacultyProfile(),
    actualRole: 'faculty',
    currentRole: 'faculty',
    isSimulatingRole: false,
    selectedSubject: makeSubjectList()[0],
    selectedSection: 'Section B',
    subjects: makeSubjectList(),
    classPhoto: VALID_IMAGE_DATA_URL,
    clientConfigured: true,
  });
  assert.equal(accessUnauthorized.canReadRoster, false);

  // Effect invalidates active readiness request and resets isLoadingReadiness = false
  currentScope = 'sub_cs501|B|CSE';
  invalidateActiveRequest(trackerRef);
  isLoadingReadiness = false;

  assert.equal(capturedSignal?.aborted, true);
  assert.equal(isLoadingReadiness, false);

  deferred.reject(new FaceEngineApiError('Face Recognition request was cancelled.', 0, 'REQUEST_CANCELLED'));
  const outcome = await promiseA;
  assert.equal(outcome.status, 'STALE_IGNORED');
  assert.equal(isLoadingReadiness, false);
});

test('Concurrency Test 6: readiness error stops loading cleanly and allows subsequent authorized retry', async () => {
  const currentScope = 'sub_cs501|A|CSE';
  const trackerRef: { current: ActiveRequestTracker | null } = { current: null };
  const nextIdRef = { current: 0 };
  let isLoadingReadiness = false;
  let attempt = 0;

  const client = {
    getAttendanceRosterReadiness: async () => {
      attempt += 1;
      if (attempt === 1) {
        throw new FaceEngineApiError('Service unavailable', 503, 'HTTP_503');
      }
      return makeReadinessDto();
    },
  };

  const errOutcome = await runGuardedRosterReadiness({
    client,
    departmentId: 'CSE',
    sectionId: 'Section A',
    subjectId: 'sub_cs501',
    expectedScopeKey: currentScope,
    getCurrentScopeKey: () => currentScope,
    isMounted: () => true,
    requestTrackerRef: trackerRef,
    nextRequestIdRef: nextIdRef,
    onLoadingChange: (loading) => {
      isLoadingReadiness = loading;
    },
  });

  assert.equal(errOutcome.status, 'ERROR');
  assert.equal(isLoadingReadiness, false);
  assert.equal(trackerRef.current, null);

  const okOutcome = await runGuardedRosterReadiness({
    client,
    departmentId: 'CSE',
    sectionId: 'Section A',
    subjectId: 'sub_cs501',
    expectedScopeKey: currentScope,
    getCurrentScopeKey: () => currentScope,
    isMounted: () => true,
    requestTrackerRef: trackerRef,
    nextRequestIdRef: nextIdRef,
    onLoadingChange: (loading) => {
      isLoadingReadiness = loading;
    },
  });

  assert.equal(okOutcome.status, 'COMPLETED');
  assert.equal(isLoadingReadiness, false);
  assert.equal(trackerRef.current, null);
});

test('Concurrency Test 7: starting photo analysis after invalidated session completes with fresh analysis', async () => {
  const keyA = buildAttendanceAnalysisSessionKey({
    subjectId: 'sub_cs501',
    section: 'Section A',
    date: '2026-08-18',
    classPhoto: VALID_IMAGE_DATA_URL,
  });
  const keyB = buildAttendanceAnalysisSessionKey({
    subjectId: 'sub_cs501',
    section: 'Section A',
    date: '2026-08-19',
    classPhoto: VALID_IMAGE_DATA_URL,
  });

  let currentKey = keyA;
  const trackerRef: { current: ActiveRequestTracker | null } = { current: null };
  const nextIdRef = { current: 0 };
  let isAnalyzing = false;
  const deferredA = createDeferred<AttendancePhotoAnalyzeResponseDTO>();
  let call = 0;

  const client = {
    analyzeAttendanceGroupPhoto: async () => {
      call += 1;
      if (call === 1) return deferredA.promise;
      return makeAnalysisDto({ processing_id: 'session_day2_ok' });
    },
  };

  const firstRun = runGuardedPhotoAnalysis({
    client,
    roster: makeRoster(),
    photoDataUrl: VALID_IMAGE_DATA_URL,
    departmentId: 'CSE',
    sectionId: 'A',
    subjectId: 'sub_cs501',
    expectedSessionKey: keyA,
    getCurrentSessionKey: () => currentKey,
    isMounted: () => true,
    requestTrackerRef: trackerRef,
    nextRequestIdRef: nextIdRef,
    onLoadingChange: (loading) => {
      isAnalyzing = loading;
    },
  });

  currentKey = keyB;
  invalidateActiveRequest(trackerRef);
  isAnalyzing = false;
  deferredA.reject(new FaceEngineApiError('Face Recognition request was cancelled.', 0, 'REQUEST_CANCELLED'));
  await firstRun;

  const secondRun = await runGuardedPhotoAnalysis({
    client,
    roster: makeRoster(),
    photoDataUrl: VALID_IMAGE_DATA_URL,
    departmentId: 'CSE',
    sectionId: 'A',
    subjectId: 'sub_cs501',
    expectedSessionKey: keyB,
    getCurrentSessionKey: () => currentKey,
    isMounted: () => true,
    requestTrackerRef: trackerRef,
    nextRequestIdRef: nextIdRef,
    onLoadingChange: (loading) => {
      isAnalyzing = loading;
    },
  });

  assert.equal(secondRun.status, 'COMPLETED');
  if (secondRun.status === 'COMPLETED') {
    assert.equal(secondRun.analysis.processing_id, 'session_day2_ok');
  }
  assert.equal(isAnalyzing, false);
});

test('Concurrency Test 8: faceEngineClient translates external AbortSignal into FaceEngineApiError REQUEST_CANCELLED', async () => {
  const externalController = new AbortController();
  const mockFetch: typeof fetch = async (_input, init) => {
    return new Promise((_resolve, reject) => {
      if (init?.signal?.aborted) {
        const abortErr = new Error('The operation was aborted.');
        abortErr.name = 'AbortError';
        reject(abortErr);
        return;
      }
      init?.signal?.addEventListener(
        'abort',
        () => {
          const abortErr = new Error('The operation was aborted.');
          abortErr.name = 'AbortError';
          reject(abortErr);
        },
        { once: true }
      );
    });
  };

  const client = createFaceEngineClient({
    baseUrl: 'https://face-engine.test',
    getIdToken: async () => 'mock-firebase-token',
    fetchImpl: mockFetch,
    timeoutMs: 5000,
  });

  const promise = client.getAttendanceRosterReadiness({
    departmentId: 'CSE',
    sectionId: 'A',
    subjectId: 'sub_cs501',
    signal: externalController.signal,
  });

  externalController.abort();

  await assert.rejects(
    promise,
    (err: unknown) =>
      err instanceof FaceEngineApiError &&
      err.code === 'REQUEST_CANCELLED' &&
      err.status === 0
  );
});
