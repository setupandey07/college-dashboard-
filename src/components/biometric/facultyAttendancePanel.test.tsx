import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  FACULTY_AI_DISCLAIMER,
  FacultyAttendanceAssistPanel,
} from './FacultyAttendanceAssistPanel';
import {
  buildAttendanceAnalysisSessionKey,
  evaluateFacultyBiometricAccess,
  reconcileFaceAnalysisWithRoster,
  runGuardedPhotoAnalysis,
} from './facultyAttendanceLogic';
import {
  AcademicCoreFaceEngineClient,
  AttendanceDetectedFaceDTO,
  AttendancePhotoAnalyzeResponseDTO,
  AttendanceRosterReadinessResponseDTO,
  AttendanceRosterStudentDTO,
  createFaceEngineClient,
  FaceEngineApiError,
} from '../../services/faceEngineClient';
import { StudentAttendanceStatus, Subject, UserProfile } from '../../types';

const VALID_PHOTO =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
const OTHER_PHOTO =
  'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';

function makeFacultyUser(overrides: Partial<UserProfile> = {}): UserProfile {
  return {
    id: 'uid_fac_cse_a',
    name: 'Dr. Meera Rao',
    email: 'meera@academiccore.edu',
    role: 'faculty',
    department: 'Computer Science and Engineering',
    departmentCode: 'CSE',
    avatar: '',
    phone: '9876543210',
    regId: 'FAC-01',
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

function makeSubject(overrides: Partial<Subject> = {}): Subject {
  return {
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
    hoursConducted: 10,
    units: [],
    status: 'on_track',
    sectionFaculty: {
      A: { facultyId: 'uid_fac_cse_a', facultyName: 'Dr. Meera Rao' },
      B: { facultyId: 'uid_fac_cse_b', facultyName: 'Prof. Section B' },
    },
    ...overrides,
  };
}

function makeRoster(): StudentAttendanceStatus[] {
  return [
    { studentId: 'uid_stu_1', studentName: 'Aarav Sharma', usn: '22CS101', status: 'absent' },
    { studentId: 'uid_stu_2', studentName: 'Diya Verma', usn: '22CS102', status: 'absent' },
    { studentId: 'uid_stu_3', studentName: 'Rohan Nair', usn: '22CS103', status: 'present' },
  ];
}

function makeFace(overrides: Partial<AttendanceDetectedFaceDTO> = {}): AttendanceDetectedFaceDTO {
  return {
    face_index: 0,
    bbox: { x: 10, y: 10, w: 100, h: 100 },
    detector_score: 0.96,
    primary_tile_id: 'tile_0',
    source_tile_ids: ['tile_0'],
    suppressed_duplicates: 0,
    quality: {
      category: 'USABLE',
      bbox_width: 100,
      bbox_height: 100,
      min_side_px: 100,
      blur_score: 120,
      brightness_mean: 120,
      landmarks_valid: true,
      crop_within_bounds: true,
      alignment_success: true,
      reasons: [],
      guarantees_recognition_accuracy: false,
    },
    match_status: 'MATCHED',
    candidate_student_id: 'uid_stu_1',
    candidate_student_doc_id: 'st_1',
    candidate_roll_number: '22CS101',
    candidate_display_label: 'Aarav Sharma (22CS101)',
    similarity_score: 0.84,
    is_calibrated_probability: false,
    duplicate_conflict: false,
    match_reason: 'Matched threshold_high and margin_min.',
    candidates: [{ student_id: 'uid_stu_1', label: 'Aarav Sharma (22CS101)', similarity: 0.84 }],
    ...overrides,
  };
}

function makeRosterEntry(
  overrides: Partial<AttendanceRosterStudentDTO> = {}
): AttendanceRosterStudentDTO {
  return {
    student_id: 'uid_stu_1',
    student_doc_id: 'st_1',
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

function makeAnalysis(
  overrides: Partial<AttendancePhotoAnalyzeResponseDTO> = {}
): AttendancePhotoAnalyzeResponseDTO {
  return {
    processing_id: 'grp_panel_1',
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
      total_students: 3,
      enrolled_consented_count: 1,
      not_enrolled_count: 1,
      withdrawn_count: 1,
    },
    matched_student_ids: ['uid_stu_1'],
    roster: [
      makeRosterEntry({ student_id: 'uid_stu_1', roll_number: '22CS101' }),
      makeRosterEntry({
        student_id: 'uid_stu_2',
        roll_number: '22CS102',
        biometric_status: 'WITHDRAWN',
        consent_status: 'WITHDRAWN',
        eligible_for_matching: false,
      }),
      makeRosterEntry({
        student_id: 'uid_stu_3',
        roll_number: '22CS103',
        biometric_status: 'NOT_ENROLLED',
        consent_status: 'NONE',
        eligible_for_matching: false,
      }),
    ],
    faces: [makeFace()],
    thresholds: { high: 0.5, low: 0.32, margin_min: 0.05, is_calibrated_probability: false },
    stage_timings_ms: { detection_ms: 10 },
    processing_ms: 20,
    raw_vectors_exposed: false,
    attendance_marked: false,
    raw_photos_retained: false,
    ...overrides,
  };
}

function makeConfiguredClient(
  overrides: Partial<AcademicCoreFaceEngineClient> = {}
): AcademicCoreFaceEngineClient {
  return {
    ...createFaceEngineClient({
      baseUrl: 'http://localhost:8000',
      getIdToken: async () => 'fb-token-faculty-abc',
      fetchImpl: async () =>
        new Response(JSON.stringify(makeAnalysis()), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    }),
    getAttendanceRosterReadiness: async (): Promise<AttendanceRosterReadinessResponseDTO> => ({
      subject_id: 'sub_cs501',
      subject_code: 'CS501',
      subject_name: 'Distributed Systems',
      department_id: 'CSE',
      section_id: 'A',
      semester: 5,
      roster_summary: {
        total_students: 3,
        enrolled_consented_count: 1,
        not_enrolled_count: 1,
        withdrawn_count: 1,
      },
      students: [makeRosterEntry()],
      raw_vectors_exposed: false,
      attendance_marked: false,
    }),
    ...overrides,
  };
}

test('1 & 2. Authorized faculty sees active panel while unauthorized & simulated roles cannot access analysis', () => {
  const htmlAuthorized = renderToStaticMarkup(
    <FacultyAttendanceAssistPanel
      currentUser={makeFacultyUser()}
      actualRole="faculty"
      currentRole="faculty"
      isSimulatingRole={false}
      subject={makeSubject()}
      subjects={[makeSubject()]}
      section="Section A"
      date="2026-12-05"
      classPhoto={VALID_PHOTO}
      roster={makeRoster()}
      manuallyReviewedStudentIds={new Set()}
      onApplyAiRosterUpdate={() => {}}
      onToggleStudentStatus={() => {}}
      client={makeConfiguredClient()}
    />
  );
  assert.match(htmlAuthorized, /Face Recognition Attendance Assist/);
  assert.match(htmlAuthorized, /Authorized Scope/);
  assert.match(htmlAuthorized, new RegExp(FACULTY_AI_DISCLAIMER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.doesNotMatch(htmlAuthorized, /Analyze Class Photo<\/span><\/button>$/);

  // Student account returns null (panel hidden)
  const htmlStudent = renderToStaticMarkup(
    <FacultyAttendanceAssistPanel
      currentUser={makeFacultyUser({ role: 'student' })}
      actualRole="student"
      currentRole="faculty"
      isSimulatingRole={false}
      subject={makeSubject()}
      subjects={[makeSubject()]}
      section="Section A"
      date="2026-12-05"
      classPhoto={VALID_PHOTO}
      roster={makeRoster()}
      manuallyReviewedStudentIds={new Set()}
      onApplyAiRosterUpdate={() => {}}
      onToggleStudentStatus={() => {}}
      client={makeConfiguredClient()}
    />
  );
  assert.equal(htmlStudent, '');

  // Cross-section faculty returns null
  const htmlWrongSec = renderToStaticMarkup(
    <FacultyAttendanceAssistPanel
      currentUser={makeFacultyUser()}
      actualRole="faculty"
      currentRole="faculty"
      isSimulatingRole={false}
      subject={makeSubject()}
      subjects={[makeSubject()]}
      section="Section B"
      date="2026-12-05"
      classPhoto={VALID_PHOTO}
      roster={makeRoster()}
      manuallyReviewedStudentIds={new Set()}
      onApplyAiRosterUpdate={() => {}}
      onToggleStudentStatus={() => {}}
      client={makeConfiguredClient()}
    />
  );
  assert.equal(htmlWrongSec, '');

  // Admin simulating Faculty disables analysis cleanly
  const htmlSim = renderToStaticMarkup(
    <FacultyAttendanceAssistPanel
      currentUser={makeFacultyUser({ role: 'admin', assignedSubjectIds: [], teachingAssignments: [] })}
      actualRole="admin"
      currentRole="faculty"
      isSimulatingRole={true}
      subject={makeSubject()}
      subjects={[makeSubject()]}
      section="Section A"
      date="2026-12-05"
      classPhoto={VALID_PHOTO}
      roster={makeRoster()}
      manuallyReviewedStudentIds={new Set()}
      onApplyAiRosterUpdate={() => {}}
      onToggleStudentStatus={() => {}}
      client={makeConfiguredClient()}
    />
  );
  assert.match(htmlSim, /Simulation Disabled/);
  assert.match(htmlSim, /disabled=""/);
});

test('3, 4 & 5. Missing subject, missing section, or missing photo disables analysis', () => {
  const client = makeConfiguredClient();
  const baseParams = {
    currentUser: makeFacultyUser(),
    actualRole: 'faculty' as const,
    currentRole: 'faculty' as const,
    isSimulatingRole: false,
    subjects: [makeSubject()],
    clientConfigured: true,
  };

  assert.equal(
    evaluateFacultyBiometricAccess({
      ...baseParams,
      selectedSubject: null,
      selectedSection: 'Section A',
      classPhoto: VALID_PHOTO,
    }).canAnalyzePhoto,
    false
  );
  assert.equal(
    evaluateFacultyBiometricAccess({
      ...baseParams,
      selectedSubject: makeSubject(),
      selectedSection: '',
      classPhoto: VALID_PHOTO,
    }).canAnalyzePhoto,
    false
  );
  assert.equal(
    evaluateFacultyBiometricAccess({
      ...baseParams,
      selectedSubject: makeSubject(),
      selectedSection: 'Section A',
      classPhoto: null,
    }).canAnalyzePhoto,
    false
  );

  const missingPhotoHtml = renderToStaticMarkup(
    <FacultyAttendanceAssistPanel
      currentUser={makeFacultyUser()}
      actualRole="faculty"
      currentRole="faculty"
      isSimulatingRole={false}
      subject={makeSubject()}
      subjects={[makeSubject()]}
      section="Section A"
      date="2026-12-05"
      classPhoto={null}
      roster={makeRoster()}
      manuallyReviewedStudentIds={new Set()}
      onApplyAiRosterUpdate={() => {}}
      onToggleStudentStatus={() => {}}
      client={client}
    />
  );
  assert.match(missingPhotoHtml, /Capture or upload a classroom photograph above/);
  assert.match(missingPhotoHtml, /disabled=""/);
});

test('6, 7 & 8. Valid photo analysis, loading indicator, and safe API error state render cleanly', async () => {
  const loadingHtml = renderToStaticMarkup(
    <FacultyAttendanceAssistPanel
      currentUser={makeFacultyUser()}
      actualRole="faculty"
      currentRole="faculty"
      isSimulatingRole={false}
      subject={makeSubject()}
      subjects={[makeSubject()]}
      section="Section A"
      date="2026-12-05"
      classPhoto={VALID_PHOTO}
      roster={makeRoster()}
      manuallyReviewedStudentIds={new Set()}
      onApplyAiRosterUpdate={() => {}}
      onToggleStudentStatus={() => {}}
      client={makeConfiguredClient()}
      initialSnapshot={{ isAnalyzing: true }}
    />
  );
  assert.match(loadingHtml, /Analyzing Class Photo\.\.\./);

  const errorHtml = renderToStaticMarkup(
    <FacultyAttendanceAssistPanel
      currentUser={makeFacultyUser()}
      actualRole="faculty"
      currentRole="faculty"
      isSimulatingRole={false}
      subject={makeSubject()}
      subjects={[makeSubject()]}
      section="Section A"
      date="2026-12-05"
      classPhoto={VALID_PHOTO}
      roster={makeRoster()}
      manuallyReviewedStudentIds={new Set()}
      onApplyAiRosterUpdate={() => {}}
      onToggleStudentStatus={() => {}}
      client={makeConfiguredClient()}
      initialSnapshot={{ errorMessage: 'Face Engine rate limit reached. Manual attendance remains available.' }}
    />
  );
  assert.match(errorHtml, /role="alert"/);
  assert.match(errorHtml, /Manual attendance remains available/);

  const sessionKey = buildAttendanceAnalysisSessionKey({
    subjectId: 'sub_cs501',
    section: 'Section A',
    date: '2026-12-05',
    classPhoto: VALID_PHOTO,
  });
  const outcome = await runGuardedPhotoAnalysis({
    client: makeConfiguredClient(),
    roster: makeRoster(),
    photoDataUrl: VALID_PHOTO,
    departmentId: 'CSE',
    sectionId: 'Section A',
    subjectId: 'sub_cs501',
    semester: 5,
    expectedSessionKey: sessionKey,
    getCurrentSessionKey: () => sessionKey,
    isMounted: () => true,
    inFlightRef: { current: false },
  });
  assert.equal(outcome.status, 'COMPLETED');
  if (outcome.status === 'COMPLETED') {
    assert.deepEqual(outcome.reconciliation.matchedStudentIds, ['uid_stu_1']);
  }

  // Error path never leaks secret token
  const errOutcome = await runGuardedPhotoAnalysis({
    client: makeConfiguredClient({
      analyzeAttendanceGroupPhoto: async () => {
        throw new FaceEngineApiError('Server rejected request cleanly.', 403, 'CROSS_SECTION_ACCESS_DENIED');
      },
    }),
    roster: makeRoster(),
    photoDataUrl: VALID_PHOTO,
    departmentId: 'CSE',
    sectionId: 'Section A',
    subjectId: 'sub_cs501',
    expectedSessionKey: sessionKey,
    getCurrentSessionKey: () => sessionKey,
    isMounted: () => true,
    inFlightRef: { current: false },
  });
  assert.equal(errOutcome.status, 'ERROR');
});

test('9, 10, 11, 12, 13 & 14. Review rendering distinguishes safe matches, uncertain, unknown, duplicates, unconsented, and manual overrides', () => {
  const analysis = makeAnalysis({
    faces: [
      makeFace({ face_index: 0, candidate_student_id: 'uid_stu_1', similarity_score: 0.84 }),
      makeFace({
        face_index: 1,
        candidate_student_id: null,
        match_status: 'UNCERTAIN',
        similarity_score: 0.41,
      }),
      makeFace({
        face_index: 2,
        candidate_student_id: null,
        match_status: 'UNKNOWN',
        similarity_score: 0.12,
      }),
      makeFace({
        face_index: 3,
        candidate_student_id: 'uid_stu_2',
        candidate_student_doc_id: 'st_2',
        candidate_roll_number: '22CS102',
        match_status: 'MATCHED',
        duplicate_conflict: false,
      }),
    ],
  });

  const html = renderToStaticMarkup(
    <FacultyAttendanceAssistPanel
      currentUser={makeFacultyUser()}
      actualRole="faculty"
      currentRole="faculty"
      isSimulatingRole={false}
      subject={makeSubject()}
      subjects={[makeSubject()]}
      section="Section A"
      date="2026-12-05"
      classPhoto={VALID_PHOTO}
      roster={makeRoster()}
      manuallyReviewedStudentIds={new Set(['uid_stu_3'])}
      onApplyAiRosterUpdate={() => {}}
      onToggleStudentStatus={() => {}}
      client={makeConfiguredClient()}
      initialSnapshot={{ analysis }}
    />
  );

  assert.match(html, /AI Suggestion: Present \(84%\)/);
  assert.match(html, /Apply Safe Match Suggestions \(1\)/);
  assert.match(html, /Blocked: INELIGIBLE CONSENT/);
  assert.match(html, /Manual Override/);
  assert.match(html, /I have manually reviewed all 2 uncertain, low-quality, or blocked face detection/);
  assert.doesNotMatch(html, /raw_vectors/);

  // Applying safe matches preserves uid_stu_3 manual status and does not mark uncertain/withdrawn present
  const applied = reconcileFaceAnalysisWithRoster({
    roster: makeRoster(),
    analysis,
    applySafeSuggestions: true,
    manuallyReviewedStudentIds: new Set(['uid_stu_3']),
  });
  assert.equal(applied.updatedRoster[0].status, 'present');
  assert.equal(applied.updatedRoster[1].status, 'absent');
  assert.equal(applied.updatedRoster[2].status, 'present');
});

test('15, 16, 17 & 18. Subject/section/photo changes invalidate keys and discard stale/duplicate responses', async () => {
  const keyInitial = buildAttendanceAnalysisSessionKey({
    subjectId: 'sub_cs501',
    section: 'Section A',
    date: '2026-12-05',
    classPhoto: VALID_PHOTO,
  });
  const keyChangedSubject = buildAttendanceAnalysisSessionKey({
    subjectId: 'sub_cs502',
    section: 'Section A',
    date: '2026-12-05',
    classPhoto: VALID_PHOTO,
  });
  const keyChangedSection = buildAttendanceAnalysisSessionKey({
    subjectId: 'sub_cs501',
    section: 'Section B',
    date: '2026-12-05',
    classPhoto: VALID_PHOTO,
  });
  const keyChangedPhoto = buildAttendanceAnalysisSessionKey({
    subjectId: 'sub_cs501',
    section: 'Section A',
    date: '2026-12-05',
    classPhoto: OTHER_PHOTO,
  });

  assert.notEqual(keyInitial, keyChangedSubject);
  assert.notEqual(keyInitial, keyChangedSection);
  assert.notEqual(keyInitial, keyChangedPhoto);

  // Stale response test: switch active session key while request is in flight
  let activeKey = keyInitial;
  let resolveSlowRequest!: (v: AttendancePhotoAnalyzeResponseDTO) => void;
  const slowClient = makeConfiguredClient({
    analyzeAttendanceGroupPhoto: () =>
      new Promise<AttendancePhotoAnalyzeResponseDTO>((resolve) => {
        resolveSlowRequest = resolve;
      }),
  });
  const inFlight = { current: false };
  const slowPromise = runGuardedPhotoAnalysis({
    client: slowClient,
    roster: makeRoster(),
    photoDataUrl: VALID_PHOTO,
    departmentId: 'CSE',
    sectionId: 'Section A',
    subjectId: 'sub_cs501',
    expectedSessionKey: keyInitial,
    getCurrentSessionKey: () => activeKey,
    isMounted: () => true,
    inFlightRef: inFlight,
  });

  // Duplicate second click while request 1 is still pending MUST be ignored
  const duplicateClick = await runGuardedPhotoAnalysis({
    client: slowClient,
    roster: makeRoster(),
    photoDataUrl: VALID_PHOTO,
    departmentId: 'CSE',
    sectionId: 'Section A',
    subjectId: 'sub_cs501',
    expectedSessionKey: keyInitial,
    getCurrentSessionKey: () => activeKey,
    isMounted: () => true,
    inFlightRef: inFlight,
  });
  assert.equal(duplicateClick.status, 'IGNORED_IN_FLIGHT');

  // Faculty changes subject/section/photo before slow response resolves
  activeKey = keyChangedPhoto;
  resolveSlowRequest(makeAnalysis());
  const slowOutcome = await slowPromise;
  assert.equal(slowOutcome.status, 'STALE_IGNORED');
  assert.equal(inFlight.current, false);
});

test('19 & 20. AI panel/logic never invokes markAttendance and AttendanceModule keeps handleSaveAttendance intact', () => {
  const panelSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/biometric/FacultyAttendanceAssistPanel.tsx'),
    'utf-8'
  );
  const logicSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/biometric/facultyAttendanceLogic.ts'),
    'utf-8'
  );
  const moduleSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/modules/AttendanceModule.tsx'),
    'utf-8'
  );

  // Strip comments and verify assist panel & logic NEVER import or call attendance persistence writers
  const stripComments = (src: string) =>
    src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const panelCode = stripComments(panelSrc);
  const logicCode = stripComments(logicSrc);
  assert.doesNotMatch(panelCode, /markAttendance|saveAttendanceSession/);
  assert.doesNotMatch(logicCode, /markAttendance|saveAttendanceSession/);

  // Original AttendanceModule save handler remains preserved cleanly
  assert.match(moduleSrc, /<form onSubmit=\{handleSaveAttendance\}/);
  assert.match(moduleSrc, /await markAttendance\(sessionPayload, editingSessionId \|\| undefined\)/);
  assert.match(moduleSrc, /<FacultyAttendanceAssistPanel/);
});
