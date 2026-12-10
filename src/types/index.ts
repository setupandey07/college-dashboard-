export type UserRole = 'admin' | 'hod' | 'faculty' | 'lab_assistant' | 'caretaker' | 'security_guard' | 'associate_dean' | 'student';

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  department: string;
  departmentCode: string;
  avatar: string;
  phone: string;
  regId: string; // Employee ID or USN
  designation?: string; // e.g. "Professor & HOD", "Assistant Professor", "Lab Technician", "B.Tech Student"
  semester?: number; // for students (e.g. 5)
  section?: string; // for students (e.g. "A")
  joiningYear: string;
  status: 'active' | 'on_leave' | 'inactive';

  // Common Profile Fields
  isProfileComplete?: boolean;
  profileCompleted?: boolean;
  dateOfBirth?: string;
  gender?: 'male' | 'female' | 'other' | 'prefer_not_to_say';
  address?: string;
  city?: string;
  state?: string;
  pincode?: string;
  emergencyContact?: string;

  // Student Specific Profile Fields
  parentName?: string;
  parentPhone?: string;
  guardianName?: string;
  guardianContact?: string;
  hostelBlock?: string;
  roomNumber?: string;
  admissionYear?: number | string;
  currentAcademicYear?: string;

  // Faculty / HOD / Lab Assistant Specific Profile Fields
  qualification?: string;
  specialization?: string;
  experience?: string;
  officeRoomNumber?: string;
  officialContact?: string;
  assignedSubjectId?: string;
  assignedSubjectName?: string;
  assignedSubjectCode?: string;
  assignedSubjectIds?: string[];
  assignedSubjectNames?: string[];
  assignedSubjectCodes?: string[];
  teachingAssignments?: FacultyTeachingAssignment[];
  hasCompletedSubjectOnboarding?: boolean;
  assignedYear?: string | number;
  assignedSection?: string;

  // Mentorship Fields
  mentorId?: string; // UID of assigned faculty mentor (for students)
  mentorName?: string; // Name of assigned faculty mentor
  mentorEmail?: string;
  mentorDepartment?: string;
  mentorAssignedAt?: string;
  mentorshipProfile?: StudentMentorshipProfile;

  // Caretaker Signature Preference
  savedSignatureDataUrl?: string;
}

export interface StudentMentorshipProfile {
  studentId: string;
  updatedAt: string;
  completedAt?: string;
  isOnboardingComplete: boolean;

  // A. Academic Background
  tenthBoard?: string;
  tenthPassingYear?: number | string;
  tenthPercentage?: number | string;
  tenthSchoolName?: string;
  twelfthOrDiplomaType?: '12th' | 'diploma';
  twelfthBoard?: string;
  twelfthPassingYear?: number | string;
  twelfthStream?: string;
  twelfthPercentage?: number | string;
  diplomaBranch?: string;

  // Current Academic Details (prefilled from profile)
  course?: string;
  department?: string;
  departmentCode?: string;
  semester?: number;
  section?: string;
  currentYear?: number | string;

  // B. Goals and Interests
  shortTermGoals?: string;
  longTermGoals?: string;
  preferredCareerPath?: string;
  skillsToDevelop?: string[];
  subjectsOfInterest?: string[];
  academicChallenges?: string;

  // C. Personal Well-being and Support (Optional)
  academicPressureLevel?: 'low' | 'moderate' | 'high';
  studyHabits?: string;
  learningDifficulties?: string;
  supportRequirements?: string;
  motivationLevel?: 'high' | 'moderate' | 'low';
}

export type MentorFollowUpStatus = 'follow_up_needed' | 'contacted' | 'monitoring' | 'resolved';

export interface MentorNote {
  id: string;
  mentorId: string;
  mentorName: string;
  mentorEmail?: string;
  studentId: string;
  studentName: string;
  studentRegId: string;
  studentEmail?: string;
  departmentId?: string;
  departmentCode: string;
  note: string;
  concernType: 'attendance' | 'academic' | 'personal' | 'career' | 'general';
  status: MentorFollowUpStatus;
  actionPlan?: string;
  createdAt: string;
  updatedAt?: any;
}

export interface DepartmentInfo {
  id: string;
  code: string;
  name: string;
  hodName: string;
  hodEmail: string;
  facultyCount: number;
  studentCount: number;
  labsCount?: number;
  avgAttendance?: number;
  syllabusCompletion?: number;
  establishedYear?: number;
  description?: string;
  phone?: string;
  location?: string;
  status?: 'active' | 'inactive';
}

export type TopicCoverageStatus = 'not_started' | 'in_progress' | 'completed';

export interface SyllabusTopic {
  id: string;
  title: string;
  description?: string;
  subunit?: string;
  subtopics?: string[];
  sourcePage?: number;
  hours: number;
  completed: boolean;
  status?: TopicCoverageStatus;
  completionDate?: string;
}

export interface SyllabusUnit {
  id: string;
  unitNumber: number;
  title: string;
  description?: string;
  sourcePage?: number;
  plannedHours: number;
  completedHours: number;
  isCompleted: boolean;
  topics: SyllabusTopic[];
}

export interface SyllabusMetadata {
  extractedSubjectName?: string;
  additionalInfo?: string;
  sourceImageUrl?: string;
  sourceImageName?: string;
  lastExtractedAt?: string;
  updatedBy?: string;
}

export interface FacultyTeachingAssignment {
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  departmentCode: string;
  semester: number;
  academicYear: string;
  section: string; // e.g. "Section A", "Section B"
  isApproved?: boolean;
  assignedAt?: string;
}

export interface SectionFacultyAssignment {
  facultyId: string;
  facultyName: string;
}

export interface Subject {
  id: string;
  code: string;
  name: string;
  department: string;
  departmentCode?: string;
  academicYear?: string;
  year?: number;
  semester: number;
  section?: string;
  classId?: string;
  credits: number;
  type: 'theory' | 'lab' | 'integrated';
  facultyId: string;
  facultyName: string;
  description?: string;
  totalHoursPlanned: number;
  hoursConducted: number;
  units: SyllabusUnit[];
  syllabusMetadata?: SyllabusMetadata;
  status: 'on_track' | 'behind_schedule' | 'completed';
  sectionFaculty?: Record<string, SectionFacultyAssignment>; // Section specific teacher assignments (e.g. { "A": { facultyId, facultyName }, "B": { ... } })
}

export interface StudentAttendanceStatus {
  studentId: string;
  studentName: string;
  usn: string;
  status: 'present' | 'absent' | 'late';
}

export interface AttendanceSession {
  id: string;
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  facultyId: string;
  facultyName?: string;
  date: string;
  time?: string;
  slot: string;
  semester: number;
  year?: number;
  department?: string;
  departmentCode?: string;
  section: string;
  batch?: string;
  topicCovered: string;
  totalStudents: number;
  presentCount: number;
  absentCount: number;
  records: StudentAttendanceStatus[];
  classPhotoUrl?: string;
  classPhotoTimestamp?: string;
  classPhotoStoragePath?: string;
  status?: string;
  submittedAt?: string;
  createdAt?: string;
  updatedAt?: any;
}

export interface StudentSubjectAttendance {
  id?: string;
  studentId?: string;
  usn?: string;
  studentName?: string;
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  totalClasses: number;
  attendedClasses: number;
  absentClasses?: number;
  percentage: number;
  facultyName: string;
  lastAttended?: string;
  status?: 'safe' | 'warning' | 'critical';
}

export interface PersonalAttendanceRecord {
  id: string;
  sessionId?: string;
  date: string;
  slot: string;
  subjectId?: string;
  subjectCode: string;
  subjectName: string;
  facultyId?: string;
  facultyName: string;
  status: 'present' | 'absent' | 'late';
  section?: string;
  semester?: number;
  topicCovered?: string;
}

export type AssessmentType = 'Minor 1' | 'Minor 2' | 'Mid Sem' | 'End Sem';

export interface StudentMarksEntry {
  studentId: string;
  studentName: string;
  usn: string;
  marksObtained: number | null;
  maxMarks: number;
  grade?: string | null;
  remarks?: string;
}

export interface AssessmentRecord {
  id: string;
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  assessmentType: AssessmentType;
  departmentId?: string;
  departmentCode?: string;
  semester: number;
  year?: number;
  section: string;
  maxMarks: number;
  date: string;
  averageScore?: number | null;
  facultyId?: string;
  facultyName?: string;
  entries: StudentMarksEntry[];
}

export interface StudentSubjectMarks {
  id?: string;
  studentId: string;
  studentName?: string;
  rollNumber?: string;
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  departmentId?: string;
  departmentCode?: string;
  year?: number;
  section?: string;
  semester?: number;
  minor1?: number | null;
  minor2?: number | null;
  midSem?: number | null;
  endSem?: number | null;
  total?: number | null;
  grade?: string | null;
  // Legacy optional fields for backward compatibility
  cia1?: number | null;
  cia2?: number | null;
  assignment?: number | null;
  practical?: number | null;
  modelExam?: number | null;
  totalInternal?: number | null;
  maxInternal?: number;
  updatedAt?: any;
}

export interface WorkloadItem {
  facultyId: string;
  facultyName: string;
  designation: string;
  department: string;
  targetWeeklyHours: number;
  currentWeeklyHours: number;
  lectureHours: number;
  labHours: number;
  tutorialHours: number;
  subjectsAssigned: {
    code: string;
    name: string;
    hours: number;
    type: 'lecture' | 'lab';
    semester: number;
    section: string;
  }[];
  status: 'optimal' | 'overload' | 'underload';
}

export interface QueryReply {
  id: string;
  senderId?: string;
  senderRole?: UserRole;
  senderName?: string;
  authorName: string; // backwards compatibility
  authorRole: UserRole; // backwards compatibility
  message: string;
  timestamp: string;
  createdAt?: any;
}

export interface AcademicQuery {
  id: string;
  ticketId: string;
  title: string;
  category: 'academic' | 'lab' | 'exam' | 'admin' | 'infrastructure';
  
  // Canonical Ownership & Sender Metadata
  createdByUserId: string; // Authenticated sender Firebase UID
  createdByRole: UserRole; // Sender role
  createdByName?: string; // Sender display name
  createdBy: string; // compatibility alias for sender UID
  studentId: string; // compatibility alias
  studentName: string; // compatibility alias
  senderEmail?: string;
  senderRole?: UserRole;
  usn: string; // sender regId / roll number
  senderDepartment?: string;

  // Canonical Recipient Information
  recipientUserId?: string; // Exact target recipient Firebase UID (Faculty, HOD, Admin)
  recipientEmail?: string; // Exact target recipient Email
  recipientRole?: UserRole;
  recipientName?: string;
  recipientType?: 'hod' | 'faculty' | 'lab_assistant' | 'admin' | 'specific_user';
  recipientDepartment?: string; // target department code (e.g. 'EEE', 'CSE')
  recipientId?: string; // compatibility alias for recipientUserId

  departmentId?: string; // Target department code / ID
  subjectId?: string; // Optional related subject ID
  subjectName?: string;
  classId?: string; // Optional class / section
  sectionId?: string;

  department: string;
  createdAt: string;
  updatedAt?: any;
  lastReadAt?: string;
  resolvedAt?: string;
  status: 'open' | 'in_progress' | 'resolved';
  priority: 'high' | 'medium' | 'low';
  description: string;
  message?: string; // alias for description
  assignedTo?: string;
  replies: QueryReply[];
}

export interface AppNotification {
  id: string;
  recipientUserId: string; // Target user UID
  userId?: string; // alias for backwards compatibility
  senderUserId?: string;
  senderName?: string;
  targetRole?: string;
  title: string;
  message: string;
  type: 'info' | 'alert' | 'warning' | 'success';
  priority?: 'urgent' | 'high' | 'normal' | 'low';
  department?: string;
  category?: string;
  attachmentName?: string;
  attachmentUrl?: string;
  validUntil?: string;
  deadline?: string;
  isRead: boolean;
  linkTab?: string;
  relatedEntity?: 'query' | 'attendance' | 'timetable' | 'marks' | 'announcement';
  relatedEntityId?: string;
  createdAt?: any;
}

export interface InnovationProject {
  id: string;
  title: string;
  domain: string;
  abstract: string;
  leadStudent: string;
  usn: string;
  teamMembers: string[];
  mentorName: string;
  department: string;
  category: 'research' | 'patent' | 'hackathon' | 'capstone';
  status: 'ideation' | 'under_review' | 'approved' | 'funded';
  fundingAmount?: string;
  submittedDate: string;
  tags: string[];
}

export interface Announcement {
  id: string;
  title: string;
  content: string;
  category: 'urgent' | 'academic' | 'exam' | 'event' | 'circular';
  targetAudience: 'all' | 'faculty' | 'students' | 'lab';
  priority?: 'urgent' | 'high' | 'normal' | 'low';
  department?: string;
  departmentCode?: string;
  authorName: string;
  authorRole: string;
  authorId?: string;
  date: string;
  isPinned: boolean;
  attachmentName?: string;
  attachmentUrl?: string;
  validUntil?: string;
  deadline?: string;
}

export interface LabEquipment {
  id: string;
  labName: string;
  department: string;
  equipmentName: string;
  assetCode: string;
  quantity: number;
  workingCount: number;
  maintenanceCount: number;
  lastServiced: string;
  status: 'operational' | 'maintenance' | 'critical';
  inCharge: string;
}

export interface AcademicBatch {
  id: string;
  name: string; // e.g. "2026 Batch", "2025 Batch", "2024 Batch", "2023 Batch"
  startYear: number;
  endYear: number;
  departmentCode?: string; // Optional if specific or institution-wide
  departmentName?: string;
  status: 'active' | 'archived';
  description?: string;
  createdAt?: string;
  updatedAt?: any;
}

export type MaterialType =
  | 'Lecture Notes'
  | 'Syllabus Copy'
  | 'Lab Manual'
  | 'Question Bank'
  | 'Reference Material'
  | 'Assignment';

export interface MasterNote {
  id: string;
  title: string;
  description: string;
  department: string; // e.g. "Electrical & Electronics Engineering"
  departmentCode: string; // e.g. "EEE"
  departmentId?: string;
  classroomId?: string;
  unitId?: string; // Stable SyllabusUnit ID
  batch?: string; // e.g. "2026 Batch"
  batchId?: string;
  academicYear: string; // e.g. "2025-2026"
  year: number; // 1, 2, 3, 4
  semester: number; // 1 to 8
  section?: string; // "Section A", "Section B", or "All Sections"
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  unitOrTopic: string; // e.g. "Unit 1: DC Machine Principles"
  materialType: MaterialType;
  fileUrl: string; // Reference URL, PDF preview, or cloud storage URL
  fileName?: string;
  fileSize?: string;
  fileType?: string;
  storagePath?: string;
  extractedText?: string;
  ocrStatus?: 'idle' | 'processing' | 'completed' | 'failed';
  ocrSourceType?: 'image' | 'digital_pdf' | 'scanned_pdf' | 'mixed_pdf';
  ocrLanguage?: string;
  ocrPageCount?: number;
  ocrChunkCount?: number;
  ocrRunId?: string;
  activeOcrRunId?: string;
  ocrStoragePath?: string;
  ocrStartedAt?: string;
  ocrProcessedAt?: string;
  ocrError?: string;
  ocrSnippet?: string;
  uploadedBy: string; // UID of authenticated user
  uploadedByName: string; // Authenticated author name
  uploadedByEmail?: string;
  uploadedByRole: UserRole;
  uploadedAt: string; // ISO date timestamp
  updatedAt?: any;
  visibility?: 'college_wide' | 'department_only';
}

export interface AccreditationEvidence {
  id: string;
  title: string;
  fileName: string;
  fileSize?: number;
  fileType?: string;
  fileUrl: string;
  storagePath?: string;
  uploadedBy: string;
  uploadedByName: string;
  uploadedByRole: string;
  department?: string;
  uploadedAt: string;
  linkedCriterionId?: string;
  linkedCycleId?: string;
  linkedAuditId?: string;
  verificationStatus: 'pending' | 'verified' | 'rejected';
  verifiedBy?: string;
  verifiedByName?: string;
  verifiedAt?: string;
  verificationRemarks?: string;
}

export interface AccreditationCriterion {
  id: string;
  code: string;
  title: string;
  description?: string;
  weightage?: number;
  department?: string;
  assignedTo?: string;
  assignedToName?: string;
  status: 'pending' | 'in_progress' | 'submitted' | 'verified' | 'non_compliant';
  verifiedBy?: string;
  verifiedAt?: string;
  verificationNotes?: string;
  requiredDocuments: string[];
  evidenceFiles?: AccreditationEvidence[];
  deadline?: string;
  score?: number;
}

export interface AccreditationCycle {
  id: string;
  name: string;
  framework: 'NAAC' | 'NBA' | 'ABET' | 'NIRF' | 'ISO' | 'AICTE' | 'CUSTOM';
  customFrameworkName?: string;
  academicYear: string;
  startDate: string;
  endDate: string;
  description?: string;
  status: 'draft' | 'active' | 'in_review' | 'completed' | 'archived';
  departments: string[];
  criteria: AccreditationCriterion[];
  createdAt: string;
  updatedAt?: any;
  createdBy: string;
  createdByName: string;
}

export interface CorrectiveAction {
  id: string;
  findingDescription: string;
  actionRequired: string;
  assignedTo: string;
  assignedToName: string;
  dueDate: string;
  status: 'open' | 'in_progress' | 'submitted_for_verification' | 'closed';
  resolutionNotes?: string;
  evidenceFiles?: AccreditationEvidence[];
  verifiedBy?: string;
  verifiedAt?: string;
  closedAt?: string;
}

export interface InternalAudit {
  id: string;
  title: string;
  auditNumber: string;
  scope: 'academic' | 'laboratory' | 'infrastructure' | 'administrative' | 'compliance';
  department: string;
  departmentCode?: string;
  auditorId: string;
  auditorName: string;
  auditDate: string;
  dueDate?: string;
  status: 'planned' | 'in_progress' | 'completed' | 'overdue';
  summary?: string;
  findings: string[];
  correctiveActions: CorrectiveAction[];
  evidenceFiles?: AccreditationEvidence[];
  accreditationCycleId?: string;
  createdAt: string;
  updatedAt?: any;
  createdBy: string;
  createdByName: string;
}

export type OutingStatus = 'pending' | 'approved' | 'rejected';

export type GateMovementStatus = 'not_departed' | 'checked_out' | 'checked_in';

export interface OutingRequest {
  id: string;
  studentUid: string;
  studentName: string;
  studentPhotoUrl?: string;
  usn: string;
  departmentCode: string;
  semester: number;
  studentEmail: string;
  studentPhone: string;
  hostelBlock: string;
  roomNumber: string;
  outingType: 'non-local';
  destinationCity: string;
  destinationAddress: string;
  reason: string;
  modeOfTransport: string;
  departureDateTime: string;
  expectedReturnDateTime: string;
  parentName: string;
  parentPhone: string;
  parentInformedConfirmed: boolean;
  status: OutingStatus;
  passCode?: string;
  caretakerUid?: string;
  caretakerName?: string;
  caretakerSignatureDataUrl?: string;
  caretakerRemarks?: string;
  parentVerifiedByCaretaker?: boolean;
  verifiedAt?: string;
  gateStatus?: GateMovementStatus;
  checkedOutAt?: string;
  checkedOutByUid?: string;
  checkedOutByName?: string;
  checkedInAt?: string;
  checkedInByUid?: string;
  checkedInByName?: string;
  gateRemarks?: string;
  createdAt: string;
  updatedAt?: any;
}

export interface GateScanLog {
  id: string;
  outingId: string;
  gatePassCode: string;
  studentUid: string;
  studentName: string;
  usn: string;
  hostelBlock: string;
  action: 'check_out' | 'check_in';
  guardUid: string;
  guardName: string;
  remarks?: string;
  scannedAt: string;
}

export type ComplaintCategory =
  | 'hostel'
  | 'mess'
  | 'wifi_it'
  | 'classroom_lab'
  | 'sanitation'
  | 'ragging_safety'
  | 'other';

export type ComplaintPriority = 'low' | 'medium' | 'high' | 'urgent';

export type ComplaintStatus = 'open' | 'in_progress' | 'resolved' | 'rejected';

export interface CampusComplaint {
  id: string;
  ticketCode: string;
  studentUid: string;
  studentName: string;
  usn: string;
  departmentCode: string;
  studentPhone: string;
  category: ComplaintCategory;
  priority: ComplaintPriority;
  title: string;
  description: string;
  location: string;
  isAnonymous: boolean;
  evidenceUrl?: string;
  status: ComplaintStatus;
  assignedToRole?: string;
  handledByUid?: string;
  handledByName?: string;
  resolutionRemarks?: string;
  resolvedAt?: string;
  studentRating?: number;
  studentFeedback?: string;
  reopenCount?: number;
  reopenReason?: string;
  createdAt: string;
  updatedAt?: any;
}

export type LeaveCategory =
  | 'medical'
  | 'on_duty_hackathon'
  | 'on_duty_sports'
  | 'on_duty_conference'
  | 'on_duty_nss_ncc'
  | 'other_official';

export type LeaveRequestStatus =
  | 'submitted'
  | 'faculty_recommended'
  | 'approved'
  | 'rejected';

export interface StudentLeaveRequest {
  id: string;
  leaveCode: string;
  studentUid: string;
  studentName: string;
  usn: string;
  departmentCode: string;
  semester: number;
  section: string;
  studentPhone: string;
  category: LeaveCategory;
  title: string;
  reason: string;
  issuerOrOrganizer: string;
  fromDate: string;
  toDate: string;
  totalDays: number;
  affectedCourseCodes: string[];
  documentUrl: string;
  status: LeaveRequestStatus;
  facultyReviewerUid?: string;
  facultyReviewerName?: string;
  facultyRemarks?: string;
  approvedByUid?: string;
  approvedByName?: string;
  approverRole?: string;
  finalRemarks?: string;
  reviewedAt?: string;
  attendanceSynced?: boolean;
  createdAt: string;
  updatedAt?: any;
}

// Associate Dean & Student Welfare (Club Events, Budget Proposals & Venue Booking)
export type WelfareEventCategory =
  | 'technical_fest'
  | 'cultural_event'
  | 'workshop_seminar'
  | 'sports_meet'
  | 'social_outreach'
  | 'club_activity';

export type CampusVenue =
  | 'main_auditorium'
  | 'seminar_hall_a'
  | 'seminar_hall_b'
  | 'open_air_theatre'
  | 'sports_complex'
  | 'central_lawn';

export type ProposalStatus =
  | 'submitted'
  | 'under_review'
  | 'approved'
  | 'revision_requested'
  | 'rejected';

export interface WelfareEventProposal {
  id: string;
  proposalCode: string; // e.g. WEL-2026-4812
  submittedByUid: string;
  submittedByName: string;
  usn: string;
  departmentCode: string;
  clubOrCouncilName: string;
  contactPhone: string;
  eventTitle: string;
  category: WelfareEventCategory;
  description: string;
  expectedParticipants: number;
  venue: CampusVenue;
  eventDate: string; // YYYY-MM-DD
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  requestedBudgetInr: number;
  approvedBudgetInr?: number;
  status: ProposalStatus;
  reviewedByUid?: string;
  reviewedByName?: string;
  reviewerRole?: UserRole;
  reviewRemarks?: string;
  reviewedAt?: string;
  createdAt: string;
  updatedAt?: any;
}

export interface NoteOcrChunk {
  id: string;
  noteId: string;
  ocrRunId: string;
  chunkIndex: number;
  pageNumber: number;
  extractionMethod: 'pdf_text' | 'tesseract_ocr';
  text: string;
  charCount: number;
  createdAt: string;
}
