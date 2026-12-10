import { UserRole } from '../../types';
import { AcademicAiIntent } from './types';

const PROHIBITED_REGEX = /\b(porn|pornography|erotic|sex|sexy|sexual|nude|nudity|nsfw|xxx|strip|fetish|orgasm|incest|rape|pedophile|masturbat|horny|kill\s+yourself|suicide\s+method|hate\s+speech|slur|f\*\*k|bitch|bastard|asshole)\b/i;

/**
 * Robust Intent Detection & Routing based on user role and query semantics
 */
export function detectAcademicIntent(query: string, role: UserRole): AcademicAiIntent {
  if (PROHIBITED_REGEX.test(query)) {
    return 'safety_violation';
  }

  const lower = query.toLowerCase().trim();

  // Campus portal workflow & how-to questions route cleanly to general (Live Gemini with NIT AP workflow guide)
  if (
    /\b(non-local|outing|gate\s*pass|caretaker|security\s*guard|qr\s*scanner|medical\s*leave|od\s*leave|on-duty|complaint|helpdesk|welfare|venue\s*booking|biometric|face\s*enrollment|face\s*recognition)\b/.test(
      lower
    ) &&
    !/\b(my\s+attendance|attendance\s+shortage|below\s+75|shortage\s+status)\b/.test(lower)
  ) {
    return 'general';
  }

  // ==========================================
  // 1. STUDENT INTENTS
  // ==========================================
  if (role === 'student') {
    // Human mentor connection intent
    if (
      lower.includes('who is my mentor') ||
      lower.includes('ask my mentor') ||
      lower.includes('ask mentor') ||
      lower.includes('my faculty mentor') ||
      lower.includes('contact mentor') ||
      lower.includes('mentor contact') ||
      lower.includes('talk to mentor')
    ) {
      return 'student_ask_mentor';
    }

    // Exam preparation
    if (
      lower.includes('prepare for exam') ||
      lower.includes('exam in') ||
      lower.includes('prepare before exams') ||
      lower.includes('exam prep') ||
      lower.includes('upcoming exam') ||
      lower.includes('finals prep') ||
      lower.includes('mid sem prep')
    ) {
      return 'student_exam_prep';
    }

    // Attendance recovery / calculation questions
    if (
      lower.includes('reach 75') ||
      lower.includes('recover') ||
      lower.includes('how many more') ||
      lower.includes('how many classes do i need') ||
      lower.includes('how many classes should i attend') ||
      lower.includes('miss the next') ||
      lower.includes('miss 2') ||
      lower.includes('safely miss') ||
      lower.includes('if i attend every class') ||
      lower.includes('when will my attendance recover') ||
      lower.includes('kitne din') ||
      lower.includes('kitni class') ||
      lower.includes('consecutive classes')
    ) {
      return 'student_attendance_recovery';
    }

    // Missed syllabus / absence catch-up
    if (
      lower.includes('what did i miss') ||
      lower.includes('what syllabus did i miss') ||
      lower.includes('missed syllabus') ||
      lower.includes('classes i missed') ||
      lower.includes('topics missed') ||
      lower.includes('covered during my absence') ||
      lower.includes('cover what i missed') ||
      lower.includes('i was absent') ||
      lower.includes('absent for') ||
      lower.includes('missed classes')
    ) {
      return 'student_missed_syllabus';
    }

    // General attendance queries
    if (
      lower.includes('check my attendance') ||
      lower.includes('my attendance') ||
      lower.includes('attendance') ||
      lower.includes('absent') ||
      lower.includes('attended') ||
      lower.includes('present') ||
      lower.includes('shortage') ||
      lower.includes('lowest attendance') ||
      lower.includes('classes have i missed') ||
      lower.includes('at risk')
    ) {
      return 'student_attendance';
    }

    // Marks and academic performance
    if (
      lower.includes('check my marks') ||
      lower.includes('my marks') ||
      lower.includes('marks') ||
      lower.includes('score') ||
      lower.includes('performance') ||
      lower.includes('cgpa') ||
      lower.includes('grade') ||
      lower.includes('minor') ||
      lower.includes('mid sem') ||
      lower.includes('end sem') ||
      lower.includes('weak subject') ||
      lower.includes('weakest') ||
      lower.includes('am i improving') ||
      lower.includes('marks falling') ||
      lower.includes('marks dropped') ||
      lower.includes('doing poorly') ||
      lower.includes('doing well')
    ) {
      return 'student_marks';
    }

    // Study planning / 7-day recovery
    if (
      lower.includes('what should i study') ||
      lower.includes('what should i study today') ||
      lower.includes('make my study plan') ||
      lower.includes('make me a study plan') ||
      lower.includes('study plan') ||
      lower.includes('recovery plan') ||
      lower.includes('7-day') ||
      lower.includes('timetable for study') ||
      lower.includes('study schedule')
    ) {
      return 'student_study_plan';
    }

    // Focus areas / priority / where am I currently
    if (
      lower.includes('focus on') ||
      lower.includes('what should i focus') ||
      lower.includes('where am i currently') ||
      lower.includes('what should i improve') ||
      lower.includes('am i falling behind') ||
      lower.includes('how can i recover') ||
      lower.includes('priority') ||
      lower.includes('immediate attention')
    ) {
      return 'student_focus_areas';
    }
  }

  // ==========================================
  // 2. FACULTY INTENTS
  // ==========================================
  if (role === 'faculty') {
    // 1. Mentee Attendance Shortage / Below 75%
    if (
      lower.includes('attendance below') ||
      lower.includes('below 75') ||
      lower.includes('shortage') ||
      lower.includes('low attendance') ||
      lower.includes('attendance issue') ||
      lower.includes('attendance shortage') ||
      lower.includes('repeated absence') ||
      (lower.includes('attendance') && (lower.includes('mentee') || lower.includes('assigned')))
    ) {
      return 'faculty_attendance_issues';
    }

    // 2. Students Needing Academic Support / At Risk
    if (
      lower.includes('academic support') ||
      lower.includes('need support') ||
      lower.includes('need attention') ||
      lower.includes('at risk') ||
      lower.includes('failing') ||
      lower.includes('falling marks') ||
      lower.includes('student risk') ||
      lower.includes('lagging') ||
      lower.includes('struggling')
    ) {
      return 'faculty_student_risk';
    }

    // 3. Mentee Performance Trends / Subject-wise Performance
    if (
      lower.includes('performance trend') ||
      lower.includes('subject-wise performance') ||
      lower.includes('subject performance') ||
      lower.includes('performance trends') ||
      lower.includes('class performance') ||
      lower.includes('how is my assigned class')
    ) {
      return 'faculty_class_performance';
    }

    // 4. Mentee Counseling & Guidance Protocol
    if (
      lower.includes('what should i discuss') ||
      lower.includes('how to counsel') ||
      lower.includes('discuss with this student') ||
      lower.includes('suggested mentor action') ||
      lower.includes('how to guide')
    ) {
      return 'faculty_mentee_guidance';
    }

    // 5. Syllabus Pacing
    if (
      lower.includes('syllabus covered') ||
      lower.includes('syllabus coverage') ||
      lower.includes('pacing')
    ) {
      return 'faculty_syllabus_coverage';
    }

    // 6. General Mentee Cohort / Roster
    if (
      lower.includes('my mentees') ||
      lower.includes('mentee') ||
      lower.includes('mentor summary') ||
      lower.includes('mentees') ||
      lower.includes('follow-up') ||
      lower.includes('interacted recently') ||
      lower.includes('unresolved concerns')
    ) {
      return 'faculty_mentees';
    }
  }

  // ==========================================
  // 3. HOD INTENTS
  // ==========================================
  if (role === 'hod') {
    if (
      lower.includes('department summary') ||
      lower.includes('department health') ||
      lower.includes('how is my department') ||
      lower.includes("this week's department summary") ||
      lower.includes('prioritize')
    ) {
      return 'hod_department_summary';
    }

    if (
      lower.includes('students at risk') ||
      lower.includes('which year needs attention') ||
      lower.includes('immediate mentor intervention') ||
      lower.includes('academic risk')
    ) {
      return 'hod_students_at_risk';
    }

    if (
      lower.includes('attendance problems') ||
      lower.includes('attendance risk') ||
      lower.includes('section has attendance')
    ) {
      return 'hod_attendance_risk';
    }

    if (
      lower.includes('query') ||
      lower.includes('queries') ||
      lower.includes('grievance') ||
      lower.includes('grievances') ||
      lower.includes('student concern') ||
      lower.includes('major student concerns')
    ) {
      return 'hod_queries_grievances';
    }

    if (
      lower.includes('mentor insight') ||
      lower.includes('mentor program') ||
      lower.includes('active mentors') ||
      lower.includes('pending follow-up') ||
      lower.includes('mentors have pending')
    ) {
      return 'hod_mentor_insights';
    }
  }

  // ==========================================
  // 4. ADMIN INTENTS
  // ==========================================
  if (role === 'admin') {
    if (
      lower.includes('institution summary') ||
      lower.includes('institutional summary') ||
      lower.includes('all departments') ||
      lower.includes('college health') ||
      lower.includes('how many students are currently flagged')
    ) {
      return 'admin_institution_summary';
    }

    if (
      lower.includes('department comparison') ||
      lower.includes('compare department') ||
      lower.includes('which department needs attention') ||
      lower.includes('departments need attention')
    ) {
      return 'admin_department_comparison';
    }

    if (
      lower.includes('mentor program') ||
      lower.includes('mentor program summary') ||
      lower.includes('low mentor engagement') ||
      lower.includes('mentor program performing')
    ) {
      return 'admin_mentor_program';
    }

    if (
      lower.includes('student concern') ||
      lower.includes('grievance') ||
      lower.includes('unresolved concerns') ||
      lower.includes('common student concerns')
    ) {
      return 'admin_student_concerns';
    }

    if (lower.includes('attendance trend')) {
      return 'admin_attendance_trends';
    }

    if (lower.includes('academic trend')) {
      return 'admin_academic_trends';
    }
  }

  // ==========================================
  // 5. CROSS-ROLE ACADEMIC & ENGINEERING INTENTS
  // ==========================================
  if (
    /^(explain|teach\s+me|what\s+is|what\s+are|how\s+does|how\s+do|principle\s+of|working\s+of|concept\s+of|derivation\s+of)/.test(lower) ||
    lower.includes('explain') ||
    lower.includes('teach me') ||
    lower.includes('working principle')
  ) {
    return 'concept';
  }

  if (
    /\b(numerical|calculate|solve|formula\s+for|substitution|calculation|find\s+the\s+value)\b/.test(lower) ||
    /(\d+\s*[\+\-\*\/]\s*\d+)/.test(lower)
  ) {
    return 'numerical';
  }

  if (
    /\b(code|program|python|c\+\+|java|javascript|algorithm|function|debug|pointer|recursion)\b/.test(lower)
  ) {
    return 'coding';
  }

  if (
    /\b(career|placement|internship|resume|interview|gate|higher\s+studies|job|salary)\b/.test(lower)
  ) {
    return 'career';
  }

  return 'general';
}
