import test from 'node:test';
import assert from 'node:assert/strict';
import {
  dataUrlToImageBlob,
  reconcileFaceAnalysisWithRoster,
  validateAttendanceCommitReadiness,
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
        B: { facultyId: 'uid_fac_cse_b', facultyName: 'Prof. Other SecB' },
      },
    },
  ];
}

function makeRoster(): StudentAttendanceStatus[] {
  return [
    { studentId: 'uid_stu_1', studentName: 'Aarav Sharma', usn: '22CS101', status: 'absent' },
    { studentId: 'uid_stu_2', studentName: 'Diya Verma', usn: '22CS102', status: 'absent' },
    { studentId: 'uid_stu_3', studentName: 'Rohan Nair', usn: '22CS103', status: 'present' },
  ];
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
    processing_id: 'grp_test_001',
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
    enrolled_roster_count: 3,
    roster_summary: {
      total_students: 3,
      enrolled_consented_count: 2,
      not_enrolled_count: 1,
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
      makeRosterStudentDto({
        student_id: 'uid_stu_3',
        student_doc_id: 'st_doc_3',
        roll_number: '22CS103',
        display_label: 'Rohan Nair (22CS103)',
        biometric_status: 'NOT_ENROLLED',
        consent_status: 'NONE',
        eligible_for_matching: false,
      }),
    ],
    faces: [makeFaceDto()],
    thresholds: { high: 0.5, low: 0.32, margin_min: 0.05, is_calibrated_probability: false },
    stage_timings_ms: { detection_ms: 12 },
    processing_ms: 25,
    raw_vectors_exposed: false,
    attendance_marked: false,
    raw_photos_retained: false,
    ...overrides,
  };
}

test('1. One valid matched identity maps to exactly one existing roster student', () => {
  const result = reconcileFaceAnalysisWithRoster({
    roster: makeRoster(),
    analysis: makeAnalysisDto(),
    applySafeSuggestions: true,
  });

  assert.deepEqual(result.matchedStudentIds, ['uid_stu_1']);
  assert.equal(result.matchesByStudentId['uid_stu_1'].decision, 'MATCHED_SAFE');
  assert.equal(result.updatedRoster.length, 3);
  assert.equal(result.updatedRoster[0].studentId, 'uid_stu_1');
  assert.equal(result.updatedRoster[0].usn, '22CS101');
  assert.equal(result.updatedRoster[0].status, 'present');
});

test('2. A matched identity absent from the roster is rejected without creating a student record', () => {
  const result = reconcileFaceAnalysisWithRoster({
    roster: makeRoster(),
    analysis: makeAnalysisDto({
      matched_student_ids: ['uid_outsider'],
      faces: [
        makeFaceDto({
          candidate_student_id: 'uid_outsider',
          candidate_student_doc_id: 'st_outsider',
          candidate_roll_number: '99CS999',
        }),
      ],
    }),
    applySafeSuggestions: true,
  });

  assert.deepEqual(result.matchedStudentIds, []);
  assert.deepEqual(result.rejectedOutOfRosterIds, ['uid_outsider']);
  assert.equal(result.updatedRoster.length, 3);
  assert.equal(result.updatedRoster[0].status, 'absent');
});

test('3. Duplicate roster identifiers are rejected safely', () => {
  const duplicatedRoster: StudentAttendanceStatus[] = [
    { studentId: 'uid_stu_1', studentName: 'Aarav One', usn: '22CS101', status: 'absent' },
    { studentId: 'uid_stu_1', studentName: 'Aarav Clone', usn: '22CS101', status: 'absent' },
    { studentId: 'uid_stu_2', studentName: 'Diya Verma', usn: '22CS102', status: 'absent' },
  ];

  const result = reconcileFaceAnalysisWithRoster({
    roster: duplicatedRoster,
    analysis: makeAnalysisDto(),
    applySafeSuggestions: true,
  });

  assert.deepEqual(result.matchedStudentIds, []);
  assert.ok(result.duplicateRosterIds.includes('uid_stu_1'));
  assert.equal(result.matchesByStudentId['uid_stu_1'].decision, 'BLOCKED_DUPLICATE_ROSTER_ID');
  assert.equal(result.updatedRoster[0].status, 'absent');
  assert.equal(result.updatedRoster[1].status, 'absent');
});

test('4. Duplicate face matches do not automatically mark a student present', () => {
  const result = reconcileFaceAnalysisWithRoster({
    roster: makeRoster(),
    analysis: makeAnalysisDto({
      faces: [
        makeFaceDto({ face_index: 0, candidate_student_id: 'uid_stu_1', similarity_score: 0.88 }),
        makeFaceDto({
          face_index: 1,
          candidate_student_id: 'uid_stu_1',
          similarity_score: 0.72,
          duplicate_conflict: true,
        }),
      ],
    }),
    applySafeSuggestions: true,
  });

  assert.deepEqual(result.matchedStudentIds, []);
  assert.ok(result.duplicateFaceConflictCount >= 1);
  assert.equal(result.matchesByStudentId['uid_stu_1'].decision, 'BLOCKED_DUPLICATE_FACE');
  assert.equal(result.updatedRoster[0].status, 'absent');
});

test('5. UNCERTAIN never becomes automatically present', () => {
  const result = reconcileFaceAnalysisWithRoster({
    roster: makeRoster(),
    analysis: makeAnalysisDto({
      matched_student_ids: [],
      faces: [
        makeFaceDto({
          match_status: 'UNCERTAIN',
          candidate_student_id: null,
          candidate_roll_number: null,
          similarity_score: 0.41,
        }),
      ],
    }),
    applySafeSuggestions: true,
  });

  assert.deepEqual(result.matchedStudentIds, []);
  assert.equal(result.uncertainFaces.length, 1);
  assert.equal(result.updatedRoster[0].status, 'absent');
  assert.equal(result.updatedRoster[1].status, 'absent');
});

test('6. UNKNOWN never becomes automatically present', () => {
  const result = reconcileFaceAnalysisWithRoster({
    roster: makeRoster(),
    analysis: makeAnalysisDto({
      matched_student_ids: [],
      faces: [
        makeFaceDto({
          match_status: 'UNKNOWN',
          candidate_student_id: null,
          candidate_roll_number: null,
          similarity_score: 0.15,
        }),
      ],
    }),
    applySafeSuggestions: true,
  });

  assert.deepEqual(result.matchedStudentIds, []);
  assert.equal(result.unknownFaces.length, 1);
  assert.equal(result.updatedRoster[0].status, 'absent');
  assert.equal(result.updatedRoster[1].status, 'absent');
});

test('7. Low-quality results never become automatically present', () => {
  const result = reconcileFaceAnalysisWithRoster({
    roster: makeRoster(),
    analysis: makeAnalysisDto({
      faces: [
        makeFaceDto({
          quality: {
            category: 'LOW_QUALITY',
            bbox_width: 20,
            bbox_height: 20,
            min_side_px: 20,
            blur_score: 12,
            brightness_mean: 40,
            landmarks_valid: true,
            crop_within_bounds: true,
            alignment_success: true,
            reasons: ['Face blurred'],
            guarantees_recognition_accuracy: false,
          },
        }),
      ],
    }),
    applySafeSuggestions: true,
  });

  assert.deepEqual(result.matchedStudentIds, []);
  assert.equal(result.lowQualityBlockedFaces.length, 1);
  assert.equal(result.matchesByStudentId['uid_stu_1'].decision, 'BLOCKED_LOW_QUALITY');
  assert.equal(result.updatedRoster[0].status, 'absent');
});

test('8. Withdrawn or unconsented identities never become automatically present', () => {
  const result = reconcileFaceAnalysisWithRoster({
    roster: makeRoster(),
    analysis: makeAnalysisDto({
      roster: [
        makeRosterStudentDto({
          student_id: 'uid_stu_1',
          biometric_status: 'WITHDRAWN',
          consent_status: 'WITHDRAWN',
          eligible_for_matching: false,
        }),
      ],
    }),
    applySafeSuggestions: true,
  });

  assert.deepEqual(result.matchedStudentIds, []);
  assert.deepEqual(result.ineligibleBlockedStudentIds, ['uid_stu_1']);
  assert.equal(result.matchesByStudentId['uid_stu_1'].decision, 'BLOCKED_INELIGIBLE_CONSENT');
  assert.equal(result.updatedRoster[0].status, 'absent');
});

test('9. Existing manual attendance decisions are preserved', () => {
  const manualRoster: StudentAttendanceStatus[] = [
    { studentId: 'uid_stu_1', studentName: 'Aarav Sharma', usn: '22CS101', status: 'absent' },
    { studentId: 'uid_stu_2', studentName: 'Diya Verma', usn: '22CS102', status: 'late' },
    { studentId: 'uid_stu_3', studentName: 'Rohan Nair', usn: '22CS103', status: 'present' },
  ];

  // Explicit manual review override protects uid_stu_1 from AI auto-change, and preview mode preserves all
  const preview = reconcileFaceAnalysisWithRoster({
    roster: manualRoster,
    analysis: makeAnalysisDto(),
    applySafeSuggestions: false,
  });
  assert.equal(preview.updatedRoster[0].status, 'absent');

  const appliedWithManualLock = reconcileFaceAnalysisWithRoster({
    roster: manualRoster,
    analysis: makeAnalysisDto(),
    applySafeSuggestions: true,
    manuallyReviewedStudentIds: new Set(['uid_stu_1']),
  });
  assert.equal(appliedWithManualLock.updatedRoster[0].status, 'absent');
  assert.equal(appliedWithManualLock.updatedRoster[1].status, 'late');
  assert.equal(appliedWithManualLock.updatedRoster[2].status, 'present');
});

test('10. Unmatched students are not silently marked absent', () => {
  const rosterWithPresentStudents: StudentAttendanceStatus[] = [
    { studentId: 'uid_stu_1', studentName: 'Aarav Sharma', usn: '22CS101', status: 'absent' },
    { studentId: 'uid_stu_2', studentName: 'Diya Verma', usn: '22CS102', status: 'present' },
    { studentId: 'uid_stu_3', studentName: 'Rohan Nair', usn: '22CS103', status: 'present' },
  ];

  const result = reconcileFaceAnalysisWithRoster({
    roster: rosterWithPresentStudents,
    analysis: makeAnalysisDto(),
    applySafeSuggestions: true,
  });

  // uid_stu_1 matched -> present; unmatched uid_stu_2 and uid_stu_3 retain their existing 'present' status
  assert.equal(result.updatedRoster[0].status, 'present');
  assert.equal(result.updatedRoster[1].status, 'present');
  assert.equal(result.updatedRoster[2].status, 'present');
});

test('11. Invalid or missing class evidence blocks commit validation', () => {
  const missingRes = validateAttendanceCommitReadiness({
    currentUser: makeFacultyProfile(),
    actualRole: 'faculty',
    currentRole: 'faculty',
    isSimulatingRole: false,
    selectedSubjectId: 'sub_cs501',
    selectedSection: 'Section A',
    subjects: makeSubjectList(),
    roster: makeRoster(),
    classPhoto: null,
  });
  assert.equal(missingRes.valid, false);
  assert.equal(missingRes.reasonCode, 'MISSING_EVIDENCE');

  const invalidRes = validateAttendanceCommitReadiness({
    currentUser: makeFacultyProfile(),
    actualRole: 'faculty',
    currentRole: 'faculty',
    isSimulatingRole: false,
    selectedSubjectId: 'sub_cs501',
    selectedSection: 'Section A',
    subjects: makeSubjectList(),
    roster: makeRoster(),
    classPhoto: 'not-a-valid-image-url',
  });
  assert.equal(invalidRes.valid, false);
  assert.equal(invalidRes.reasonCode, 'INVALID_EVIDENCE');
});

test('12. Unauthorized subject or section blocks commit validation', () => {
  const wrongSectionRes = validateAttendanceCommitReadiness({
    currentUser: makeFacultyProfile(),
    actualRole: 'faculty',
    currentRole: 'faculty',
    isSimulatingRole: false,
    selectedSubjectId: 'sub_cs501',
    selectedSection: 'Section B',
    subjects: makeSubjectList(),
    roster: makeRoster(),
    classPhoto: VALID_IMAGE_DATA_URL,
  });
  assert.equal(wrongSectionRes.valid, false);
  assert.equal(wrongSectionRes.reasonCode, 'SUBJECT_SECTION_UNAUTHORIZED');
});

test('13. Role-simulated faculty use is rejected when actual identity authorization is insufficient', () => {
  const studentSimFaculty = validateAttendanceCommitReadiness({
    currentUser: makeFacultyProfile({ role: 'student' }),
    actualRole: 'student',
    currentRole: 'faculty',
    isSimulatingRole: true,
    selectedSubjectId: 'sub_cs501',
    selectedSection: 'Section A',
    subjects: makeSubjectList(),
    roster: makeRoster(),
    classPhoto: VALID_IMAGE_DATA_URL,
  });
  assert.equal(studentSimFaculty.valid, false);
  assert.equal(studentSimFaculty.reasonCode, 'SIMULATION_UNAUTHORIZED');

  const unassignedFacultySim = validateAttendanceCommitReadiness({
    currentUser: makeFacultyProfile({
      id: 'uid_other_fac',
      assignedSubjectIds: [],
      teachingAssignments: [],
    }),
    actualRole: 'faculty',
    currentRole: 'faculty',
    isSimulatingRole: true,
    selectedSubjectId: 'sub_cs501',
    selectedSection: 'Section A',
    subjects: makeSubjectList(),
    roster: makeRoster(),
    classPhoto: VALID_IMAGE_DATA_URL,
  });
  assert.equal(unassignedFacultySim.valid, false);
  assert.equal(unassignedFacultySim.reasonCode, 'SIMULATION_UNAUTHORIZED');
});

test('14. Unresolved ambiguous results require faculty review before commit validation passes', () => {
  const reconciliation = reconcileFaceAnalysisWithRoster({
    roster: makeRoster(),
    analysis: makeAnalysisDto({
      matched_student_ids: [],
      faces: [
        makeFaceDto({
          match_status: 'UNCERTAIN',
          candidate_student_id: null,
          similarity_score: 0.42,
        }),
      ],
    }),
    applySafeSuggestions: false,
  });

  const blocked = validateAttendanceCommitReadiness({
    currentUser: makeFacultyProfile(),
    actualRole: 'faculty',
    currentRole: 'faculty',
    isSimulatingRole: false,
    selectedSubjectId: 'sub_cs501',
    selectedSection: 'Section A',
    subjects: makeSubjectList(),
    roster: makeRoster(),
    classPhoto: VALID_IMAGE_DATA_URL,
    reconciliation,
    ambiguousResultsReviewed: false,
  });
  assert.equal(blocked.valid, false);
  assert.equal(blocked.reasonCode, 'AMBIGUOUS_RESULTS_UNREVIEWED');

  const reviewedOk = validateAttendanceCommitReadiness({
    currentUser: makeFacultyProfile(),
    actualRole: 'faculty',
    currentRole: 'faculty',
    isSimulatingRole: false,
    selectedSubjectId: 'sub_cs501',
    selectedSection: 'Section A',
    subjects: makeSubjectList(),
    roster: makeRoster(),
    classPhoto: VALID_IMAGE_DATA_URL,
    reconciliation,
    ambiguousResultsReviewed: true,
  });
  assert.equal(reviewedOk.valid, true);
  assert.equal(reviewedOk.reasonCode, 'OK');
});

test('15. Safe reviewed result passes commit validation cleanly and dataUrlToImageBlob decodes valid image', () => {
  const blob = dataUrlToImageBlob(VALID_IMAGE_DATA_URL);
  assert.equal(blob.type, 'image/png');
  assert.ok(blob.size > 0);
  assert.throws(() => dataUrlToImageBlob('javascript:alert(1)'));

  const reconciliation = reconcileFaceAnalysisWithRoster({
    roster: makeRoster(),
    analysis: makeAnalysisDto(),
    applySafeSuggestions: true,
  });

  const result = validateAttendanceCommitReadiness({
    currentUser: makeFacultyProfile(),
    actualRole: 'faculty',
    currentRole: 'faculty',
    isSimulatingRole: false,
    selectedSubjectId: 'sub_cs501',
    selectedSection: 'Section A',
    subjects: makeSubjectList(),
    roster: reconciliation.updatedRoster,
    classPhoto: VALID_IMAGE_DATA_URL,
    reconciliation,
    ambiguousResultsReviewed: false,
  });
  assert.equal(result.valid, true);
  assert.equal(result.reasonCode, 'OK');
});

test('16. API client sends Authorization header, query/multipart payloads, and never forces multipart boundary', async () => {
  const requests: Array<{ url: string; method: string; headers: Headers; body: unknown }> = [];
  const client = createFaceEngineClient({
    baseUrl: 'http://localhost:8000',
    getIdToken: async () => 'fb-faculty-secret-token-xyz',
    fetchImpl: async (input, init) => {
      const headers = new Headers(init?.headers);
      requests.push({
        url: String(input),
        method: String(init?.method || 'GET'),
        headers,
        body: init?.body,
      });

      if (String(input).includes('/roster-readiness')) {
        const dto: AttendanceRosterReadinessResponseDTO = {
          subject_id: 'sub_cs501',
          subject_code: 'CS501',
          subject_name: 'Distributed Systems',
          department_id: 'CSE',
          section_id: 'A',
          semester: 5,
          roster_summary: {
            total_students: 3,
            enrolled_consented_count: 2,
            not_enrolled_count: 1,
            withdrawn_count: 0,
          },
          students: [makeRosterStudentDto()],
          raw_vectors_exposed: false,
          attendance_marked: false,
        };
        return new Response(JSON.stringify(dto), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }

      return new Response(JSON.stringify(makeAnalysisDto()), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    },
  });

  const ready = await client.getAttendanceRosterReadiness({
    departmentId: 'CSE',
    sectionId: 'Section A',
    subjectId: 'sub_cs501',
    semester: 5,
  });
  assert.equal(ready.roster_summary.enrolled_consented_count, 2);
  assert.equal(
    requests[0].url,
    'http://localhost:8000/api/v1/attendance/roster-readiness?department_id=CSE&section_id=Section+A&subject_id=sub_cs501&semester=5'
  );
  assert.equal(requests[0].headers.get('Authorization'), 'Bearer fb-faculty-secret-token-xyz');

  const photoBlob = dataUrlToImageBlob(VALID_IMAGE_DATA_URL);
  const analysis = await client.analyzeAttendanceGroupPhoto({
    file: photoBlob,
    filename: 'room.png',
    departmentId: 'CSE',
    sectionId: 'Section A',
    subjectId: 'sub_cs501',
    semester: 5,
    useTiling: true,
    topK: 3,
  });
  assert.equal(analysis.processing_id, 'grp_test_001');
  assert.equal(requests[1].url, 'http://localhost:8000/api/v1/attendance/analyze-photo');
  assert.equal(requests[1].method, 'POST');
  assert.equal(requests[1].headers.get('Content-Type'), null);
  assert.ok(requests[1].body instanceof FormData);
  const sentForm = requests[1].body as FormData;
  assert.equal(sentForm.get('department_id'), 'CSE');
  assert.equal(sentForm.get('section_id'), 'Section A');
  assert.equal(sentForm.get('subject_id'), 'sub_cs501');
  assert.equal(sentForm.get('semester'), '5');
  assert.ok(sentForm.get('file') instanceof Blob);
});

test('17. API client handles auth failure, unsafe backend flags, and non-retrying network errors safely', async () => {
  const noTokenClient = createFaceEngineClient({
    baseUrl: 'http://localhost:8000',
    getIdToken: async () => null,
  });
  await assert.rejects(
    () =>
      noTokenClient.getAttendanceRosterReadiness({
        departmentId: 'CSE',
        sectionId: 'A',
        subjectId: 'sub_cs501',
      }),
    (err: unknown) => err instanceof FaceEngineApiError && err.code === 'UNAUTHENTICATED'
  );

  // Reject unsafe responses: raw_vectors_exposed, attendance_marked, raw_photos_retained
  const unsafeFlags: Array<Record<string, unknown>> = [
    { ...makeAnalysisDto(), raw_vectors_exposed: true },
    { ...makeAnalysisDto(), attendance_marked: true },
    { ...makeAnalysisDto(), raw_photos_retained: true },
  ];
  const photoBlob = dataUrlToImageBlob(VALID_IMAGE_DATA_URL);

  for (const unsafePayload of unsafeFlags) {
    const unsafeClient = createFaceEngineClient({
      baseUrl: 'http://localhost:8000',
      getIdToken: async () => 'fb-faculty-token-secret',
      fetchImpl: async () =>
        new Response(JSON.stringify(unsafePayload), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    });
    await assert.rejects(
      () =>
        unsafeClient.analyzeAttendanceGroupPhoto({
          file: photoBlob,
          departmentId: 'CSE',
          sectionId: 'A',
          subjectId: 'sub_cs501',
        }),
      (err: unknown) =>
        err instanceof FaceEngineApiError &&
        err.code === 'UNSAFE_BIOMETRIC_RESPONSE' &&
        !err.message.includes('fb-faculty-token-secret')
    );
  }

  // Verify failed request is NOT silently retried (fetch called strictly once)
  let fetchCalls = 0;
  const networkFailClient = createFaceEngineClient({
    baseUrl: 'http://localhost:8000',
    getIdToken: async () => 'fb-faculty-token-secret',
    fetchImpl: async () => {
      fetchCalls += 1;
      throw new Error('ECONNREFUSED');
    },
  });
  await assert.rejects(
    () =>
      networkFailClient.analyzeAttendanceGroupPhoto({
        file: photoBlob,
        departmentId: 'CSE',
        sectionId: 'A',
        subjectId: 'sub_cs501',
      }),
    (err: unknown) =>
      err instanceof FaceEngineApiError &&
      err.code === 'NETWORK_ERROR' &&
      !err.message.includes('fb-faculty-token-secret')
  );
  assert.equal(fetchCalls, 1);
});

test('18. >=70% match marks Present, <70% (69%) and unmatched mark Absent while preserving manual overrides', () => {
  const roster: StudentAttendanceStatus[] = [
    { studentId: 'uid_stu_1', studentName: 'Aarav Sharma', usn: '22CS101', status: 'absent' },
    { studentId: 'uid_stu_2', studentName: 'Diya Verma', usn: '22CS102', status: 'present' },
    { studentId: 'uid_stu_3', studentName: 'Rohan Nair', usn: '22CS103', status: 'present' },
    { studentId: 'uid_stu_4', studentName: 'Priya Singh', usn: '22CS104', status: 'present' },
  ];

  const analysis = makeAnalysisDto({
    matched_student_ids: ['uid_stu_1', 'uid_stu_2'],
    roster: [
      makeRosterStudentDto({ student_id: 'uid_stu_1', roll_number: '22CS101' }),
      makeRosterStudentDto({ student_id: 'uid_stu_2', student_doc_id: 'st_doc_2', roll_number: '22CS102' }),
      makeRosterStudentDto({ student_id: 'uid_stu_3', student_doc_id: 'st_doc_3', roll_number: '22CS103', biometric_status: 'NOT_ENROLLED', consent_status: 'NONE', eligible_for_matching: false }),
      makeRosterStudentDto({ student_id: 'uid_stu_4', student_doc_id: 'st_doc_4', roll_number: '22CS104', biometric_status: 'NOT_ENROLLED', consent_status: 'NONE', eligible_for_matching: false }),
    ],
    faces: [
      // Exactly 70% -> MATCHED_SAFE -> Present
      makeFaceDto({
        face_index: 0,
        candidate_student_id: 'uid_stu_1',
        candidate_student_doc_id: 'st_doc_1',
        candidate_roll_number: '22CS101',
        similarity_score: 0.70,
      }),
      // 69% -> below 70% threshold -> BLOCKED_LOW_CONFIDENCE -> Absent
      makeFaceDto({
        face_index: 1,
        candidate_student_id: 'uid_stu_2',
        candidate_student_doc_id: 'st_doc_2',
        candidate_roll_number: '22CS102',
        similarity_score: 0.69,
      }),
    ],
  });

  // Preview mode (applySafeSuggestions: false) NEVER mutates roster
  const preview = reconcileFaceAnalysisWithRoster({
    roster,
    analysis,
    applySafeSuggestions: false,
    markUnmatchedAbsent: true,
  });
  assert.equal(preview.updatedRoster[0].status, 'absent');
  assert.equal(preview.updatedRoster[1].status, 'present');
  assert.equal(preview.matchesByStudentId['uid_stu_1'].decision, 'MATCHED_SAFE');
  assert.equal(preview.matchesByStudentId['uid_stu_2'].decision, 'BLOCKED_LOW_CONFIDENCE');

  // Faculty clicks Apply AI Suggestions (with uid_stu_4 manually overridden as present)
  const applied = reconcileFaceAnalysisWithRoster({
    roster,
    analysis,
    applySafeSuggestions: true,
    markUnmatchedAbsent: true,
    manuallyReviewedStudentIds: new Set(['uid_stu_4']),
  });
  assert.equal(applied.updatedRoster[0].status, 'present'); // 70% -> Present
  assert.equal(applied.updatedRoster[1].status, 'absent');  // 69% -> Absent
  assert.equal(applied.updatedRoster[2].status, 'absent');  // Unmatched -> Absent
  assert.equal(applied.updatedRoster[3].status, 'present'); // Manual override preserved
});

test('19. Commit validation blocks submission after AI apply until faculty explicitly approves', () => {
  const reconciliation = reconcileFaceAnalysisWithRoster({
    roster: makeRoster(),
    analysis: makeAnalysisDto(),
    applySafeSuggestions: true,
    markUnmatchedAbsent: true,
  });

  const unapproved = validateAttendanceCommitReadiness({
    currentUser: makeFacultyProfile(),
    actualRole: 'faculty',
    currentRole: 'faculty',
    isSimulatingRole: false,
    selectedSubjectId: 'sub_cs501',
    selectedSection: 'Section A',
    subjects: makeSubjectList(),
    roster: reconciliation.updatedRoster,
    classPhoto: VALID_IMAGE_DATA_URL,
    reconciliation,
    aiSuggestionsApplied: true,
    facultyAiApproved: false,
  });
  assert.equal(unapproved.valid, false);
  assert.equal(unapproved.reasonCode, 'AI_APPROVAL_REQUIRED');

  const approved = validateAttendanceCommitReadiness({
    currentUser: makeFacultyProfile(),
    actualRole: 'faculty',
    currentRole: 'faculty',
    isSimulatingRole: false,
    selectedSubjectId: 'sub_cs501',
    selectedSection: 'Section A',
    subjects: makeSubjectList(),
    roster: reconciliation.updatedRoster,
    classPhoto: VALID_IMAGE_DATA_URL,
    reconciliation,
    aiSuggestionsApplied: true,
    facultyAiApproved: true,
  });
  assert.equal(approved.valid, true);
  assert.equal(approved.reasonCode, 'OK');
});
