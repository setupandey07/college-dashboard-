import { requestAuthenticatedAiAssistant, withOfflineAiNotice } from '../aiApiClient';
import { UserRole } from '../../types';
import { ScopedAcademicContext, AiIntelligenceResponse, AiResponseSource } from './types';
import { detectAcademicIntent } from './intentRouter';
import {
  calculateStudentAttendance,
  calculateMissedSyllabus,
  calculateStudentMarksPerformance,
  calculateFacultyRisk,
  calculateHodDepartmentHealth,
  calculateAdminInstitutionHealth
} from './academicAnalytics';
import {
  formatStudentAttendanceResponse,
  formatMissedSyllabusResponse,
  formatStudentMarksResponse,
  formatFacultyRiskResponse,
  formatHodHealthResponse,
  formatAdminSummaryResponse
} from './formatters';

// AI calls execute strictly via /api/ai-assistant on the server (no client Gemini keys)

const SAFETY_REFUSAL_RESPONSE = `I'm here to help with your studies, academics, career, and student support. Let's keep the conversation focused on that. 🙂

Would you like to:
- 💡 **Check your attendance status & recovery requirements**
- 📚 **Review missed syllabus topics & study recovery plan**
- 🎯 **Analyze your assessment scores & performance trends**
- 🚀 **Prepare for engineering exams, numericals, or career goals**`;

/**
 * Master Academic Intelligence Dispatcher
 */
export async function queryAcademicIntelligence(
  query: string,
  context: ScopedAcademicContext,
  history: Array<{ role?: 'user' | 'model'; sender?: 'user' | 'ai' | 'assistant'; text: string }> = []
): Promise<AiIntelligenceResponse> {
  const role = context.role;
  const intent = detectAcademicIntent(query, role);
  const normalizedHistory = history
    .slice(-8)
    .filter((m) => m && typeof m.text === 'string' && m.text.trim().length > 0)
    .map((m) => ({
      role: (m.role || (m.sender === 'user' ? 'user' : 'model')) as 'user' | 'model',
      text: m.text.trim().slice(0, 2000)
    }));

  // 1. Safety Guardrail
  if (intent === 'safety_violation') {
    return {
      text: SAFETY_REFUSAL_RESPONSE,
      intent: 'safety_violation',
      suggestedFollowUps: getRoleSuggestedFollowUps(role),
      hasRealData: true,
      responseSource: 'verified_analytics'
    };
  }

  // 2. Compute Scoped Deterministic Analytics according to detected intent
  let responseText = '';
  let calculatedMetrics: Record<string, any> | undefined;
  let responseSource: AiResponseSource = 'verified_analytics';

  switch (intent) {
    case 'student_attendance':
    case 'student_attendance_recovery': {
      const queryLower = query.toLowerCase();
      const resolvedList = context.student?.resolvedAttendance || [];
      const specificSub = resolvedList.find(s =>
        queryLower.includes(s.subjectName.toLowerCase()) ||
        queryLower.includes(s.subjectCode.toLowerCase()) ||
        (queryLower.includes('dc') && s.subjectName.toLowerCase().includes('dc')) ||
        (queryLower.includes('math') && s.subjectName.toLowerCase().includes('math')) ||
        (queryLower.includes('machine') && s.subjectName.toLowerCase().includes('machine'))
      );

      if (specificSub) {
        const conducted = specificSub.totalClasses;
        const attended = specificSub.attendedClasses;
        const currentPct = specificSub.percentage;
        const threshold = context.threshold || 75;
        const isEligible = currentPct >= threshold;
        const needed = Math.max(0, Math.ceil((0.75 * conducted - attended) / 0.25));
        const safeMiss = Math.max(0, Math.floor((attended - 0.75 * conducted) / 0.75));

        responseText = `### Attendance Status: ${specificSub.subjectName} (${specificSub.subjectCode})
- **Current Standing**: **${currentPct}%** (${attended}/${conducted} classes attended)
- **Exam Status**: ${isEligible ? '🟢 Safe (Eligible)' : '🔴 Below Statutory 75%'}

### Recovery & Margin
${isEligible
  ? `- You can safely miss up to **${safeMiss}** more classes while maintaining $\\ge 75\\%$.`
  : `- You must attend **${needed} consecutive future classes** without absence to reach ${threshold}%.`}

### Action
- Ensure 100% attendance in your upcoming **${specificSub.subjectName}** lectures and laboratory sessions.`;
        calculatedMetrics = { specificSub, needed, safeMiss, currentPct };
      } else {
        const attCalc = calculateStudentAttendance(context);
        responseText = formatStudentAttendanceResponse(attCalc, intent === 'student_attendance_recovery');
        calculatedMetrics = attCalc;
      }
      break;
    }

    case 'student_ask_mentor': {
      const mentor = context.student?.mentor;
      if (!mentor) {
        responseText = `### Faculty Mentorship Status
Your profile does not currently have an assigned faculty mentor recorded in the system.

### Recommended Steps:
1. Reach out to your **Head of Department (${context.user.departmentCode || context.user.department})** or class teacher for official mentor assignment.
2. In the meantime, you can ask me anything about your syllabus, attendance recovery, marks, or study plans!`;
      } else {
        responseText = `### Your Faculty Mentor: ${mentor.name}
- **Department**: ${mentor.department || context.user.department}
- **Designation / Role**: ${mentor.designation || 'Faculty Mentor'}
- **Contact / Office**: ${mentor.email || mentor.phone || 'AcademicCore Internal Messaging'}

### How to Connect:
You can communicate directly with ${mentor.name} by clicking the **[Ask My Mentor]** button on your dashboard. Your question will be submitted securely as an academic query directed specifically to your mentor.`;
      }
      calculatedMetrics = { mentor };
      break;
    }

    case 'student_exam_prep': {
      const marksCalc = calculateStudentMarksPerformance(context);
      const attCalc = calculateStudentAttendance(context);
      const enrolled = context.student?.enrolledSubjects || [];
      const weakSubs = marksCalc.needsAttentionSubjects.concat(marksCalc.criticalSubjects);
      const focusSub = weakSubs.length > 0 ? weakSubs[0].subject : (enrolled[0]?.name || 'Core Engineering');

      const examPrompt = `You are helping NIT AP student ${context.user.name} (${context.user.departmentCode || 'Engineering'}) prepare for exams.
GROUNDED RECORDS:
- Overall Attendance: ${attCalc.currentPct}% (${attCalc.attended}/${attCalc.conducted})
- Enrolled Subjects: ${enrolled.map(s => `${s.name} (${s.code})`).join(', ') || 'Core Engineering'}
- Priority / Weak Subjects: ${weakSubs.map(w => `${w.subject} (${w.score}%)`).join(', ') || focusSub}
Tailor the answer directly to the user's requested timeframe/subject accurately.`;

      const liveExam = await requestAuthenticatedAiAssistant({
        mode: 'intelligence',
        prompt: query,
        systemPrompt: examPrompt,
        history: normalizedHistory
      });

      if (liveExam.ok && liveExam.text) {
        responseText = liveExam.text;
        responseSource = 'live_gemini';
      } else {
        responseText = withOfflineAiNotice(
          `### Comprehensive Exam Preparation Cadence
Targeting upcoming semester Continuous Internal Assessments (CIA) and Final Examinations.

### 1. High-Priority Focus Area
- **Primary Subject**: **${focusSub}** (Identified as requiring reinforcement based on internal assessment records).
- **Benchmark Goal**: Maintain average score $\\ge 60\\%$ to secure optimal semester grades.

### 2. Structured Revision Framework
- **Day 1 (Core Concepts & Derivations)**: Re-derive all fundamental equations from Units 1 and 2.
- **Day 2 (Numerical Problem Solving)**: Solve textbook exercise numericals and past question papers.
- **Day 3 (Timed Mock & Formula Review)**: Self-timed mock test and rapid formula consolidation.`,
          liveExam.errorMessage
        );
        responseSource = 'offline_fallback';
      }
      calculatedMetrics = { focusSub, weakSubs };
      break;
    }

    case 'student_missed_syllabus': {
      const missedCalc = calculateMissedSyllabus(context);
      responseText = formatMissedSyllabusResponse(missedCalc);
      calculatedMetrics = missedCalc;
      break;
    }

    case 'student_marks': {
      const marksCalc = calculateStudentMarksPerformance(context);
      responseText = formatStudentMarksResponse(marksCalc);
      calculatedMetrics = marksCalc;
      break;
    }

    case 'student_study_plan':
    case 'student_focus_areas': {
      const attCalc = calculateStudentAttendance(context);
      const marksCalc = calculateStudentMarksPerformance(context);
      const missedCalc = calculateMissedSyllabus(context);

      const weakSubj = marksCalc.needsAttentionSubjects.concat(marksCalc.criticalSubjects);
      const targetSub = weakSubj.length > 0 ? weakSubj[0].subject : 'Core Engineering Subjects';

      const planPrompt = `You are creating a customized study/revision plan for NIT AP student ${context.user.name} (${context.user.departmentCode || 'Engineering'}).
GROUNDED RECORDS:
- Overall Attendance: ${attCalc.currentPct}% (${attCalc.attended}/${attCalc.conducted})
- Priority Weak Subjects: ${weakSubj.map(w => `${w.subject} (${w.score}%)`).join(', ') || targetSub}
- Missed Syllabus Topics Count: ${missedCalc.identifiedTopics.length}
Follow the exact timeframe requested in the user's message (e.g., 3-day plan vs 7-day plan).`;

      const livePlan = await requestAuthenticatedAiAssistant({
        mode: 'intelligence',
        prompt: query,
        systemPrompt: planPrompt,
        history: normalizedHistory
      });

      if (livePlan.ok && livePlan.text) {
        responseText = livePlan.text;
        responseSource = 'live_gemini';
      } else {
        responseText = withOfflineAiNotice(
          `### Goal
Raise academic performance and ensure 100% exam eligibility before semester finals.

### Priority Topics
1. **${targetSub}**: Focus on high-weightage derivations and numerical assignments.
2. **Attendance Maintenance**: Attend scheduled classes to preserve $\\ge 75\\%$.
${missedCalc.identifiedTopics.length > 0 ? `3. **Missed Topics Catch-Up**: Review ${missedCalc.identifiedTopics[0].topicTitle}.` : '3. **Formula Revision**: Consolidate formula sheet across evaluated units.'}

### Revision Schedule
- **Day 1**: High-weightage concepts & past paper problems for ${targetSub}.
- **Day 2**: Lab derivations, numericals, and missed unit notes.
- **Day 3**: Timed practice problems and 2-page formula sheet review.`,
          livePlan.errorMessage
        );
        responseSource = 'offline_fallback';
      }
      calculatedMetrics = { attCalc, marksCalc, missedCalc };
      break;
    }

    case 'faculty_mentee_guidance': {
      responseText = `### Mentee Counseling & Guidance Protocol
When advising assigned students on academic performance and attendance:

### 1. Root Cause Identification
- For attendance drops, determine if absences were due to illness, transport, or family circumstances before discussing administrative penalties.
- For marks decline, review whether difficulties are conceptual (theory) or analytical (numericals).

### 2. Concrete Recovery Milestones
- Establish a 2-week target (e.g. 100% attendance in scheduled classes for the next 10 academic days).
- Recommend specific lecture units and problem sets from the course syllabus.

### 3. Record Private Notes
- Use the **Add Note** option in Mentor Insight to document student responses and set status to **Contacted** or **Monitoring**.`;
      break;
    }

    case 'faculty_student_risk':
    case 'faculty_attendance_issues': {
      const riskCalc = calculateFacultyRisk(context);
      const isAttendanceOnly = intent === 'faculty_attendance_issues';
      responseText = formatFacultyRiskResponse(riskCalc, isAttendanceOnly);
      calculatedMetrics = riskCalc;
      break;
    }

    case 'faculty_mentees': {
      const mentees = context.faculty?.mentees || [];
      if (mentees.length === 0) {
        responseText = `### Mentee Summary
You currently have no students assigned under your direct faculty mentorship program. Contact your Head of Department to allocate mentees.`;
      } else {
        const rows = mentees.map(m =>
          `- **${m.name}** (${m.regId || 'USN'}): ${m.department || context.user.department} • Year ${m.currentAcademicYear || (m.semester ? Math.ceil(m.semester / 2) : 1)} ${m.section ? `• Section ${m.section}` : ''}`
        ).join('\n');

        responseText = `### Mentee Cohort Summary
- **Total Assigned Mentees**: ${mentees.length} students

### Mentee Cohort Roster:
${rows}

### Guidance
Review attendance and assessment scores bi-weekly to prevent exam shortage issues and identify students requiring academic counseling.`;
      }
      break;
    }

    case 'faculty_class_performance':
    case 'faculty_syllabus_coverage': {
      const queryLower = query.toLowerCase();
      const isMenteeTrendQuery = queryLower.includes('mentee') || queryLower.includes('performance trend');
      const mentees = context.faculty?.mentees || [];
      const menteeMarks = context.faculty?.menteeMarksRecords || [];
      const menteeAttendance = context.faculty?.menteeAttendanceRecords || [];

      if (isMenteeTrendQuery && mentees.length > 0) {
        const subjectStatsMap = new Map<string, { subjectName: string; marks: number[]; attPcts: number[] }>();

        menteeMarks.forEach(m => {
          const key = m.subjectCode || m.subjectName;
          if (!key) return;
          const entry = subjectStatsMap.get(key) || { subjectName: m.subjectName || key, marks: [], attPcts: [] };
          if (m.total !== null && m.total !== undefined) entry.marks.push(m.total);
          subjectStatsMap.set(key, entry);
        });

        menteeAttendance.forEach(a => {
          const key = a.subjectCode || a.subjectName;
          if (!key) return;
          const entry = subjectStatsMap.get(key) || { subjectName: a.subjectName || key, marks: [], attPcts: [] };
          if (a.percentage !== undefined && a.percentage !== null) entry.attPcts.push(a.percentage);
          subjectStatsMap.set(key, entry);
        });

        if (subjectStatsMap.size === 0) {
          responseText = `### Mentee Subject-Wise Performance Trends
- **Cohort Size**: ${mentees.length} assigned mentees
- **Assessment Records**: No Continuous Internal Assessment (CIA) marks or attendance records have been published for this cohort yet.

### Recommendation:
Check with department exam coordinators once Minor 1 or Mid-term assessment rosters are published.`;
        } else {
          const rows = Array.from(subjectStatsMap.entries()).map(([code, stat]) => {
            const avgMark = stat.marks.length > 0
              ? `${Math.round(stat.marks.reduce((a, b) => a + b, 0) / stat.marks.length)}%`
              : 'Marks not published';
            const avgAtt = stat.attPcts.length > 0
              ? `${Math.round(stat.attPcts.reduce((a, b) => a + b, 0) / stat.attPcts.length)}%`
              : 'Attendance not logged';
            return `- **${stat.subjectName}** (${code}): Average CIA: **${avgMark}** | Average Attendance: **${avgAtt}**`;
          }).join('\n');

          responseText = `### Mentee Subject-Wise Performance Trends
- **Cohort Size**: ${mentees.length} assigned students

### Subject Performance Ledger:
${rows}

### Academic Guidance:
- Focus counseling on subjects where assessment marks are lagging below 50%.
- Review tutorial problem sheets with respective subject teachers.`;
        }
        break;
      }

      const subs = context.faculty?.assignedSubjects || [];
      if (subs.length === 0) {
        responseText = `### Class & Syllabus Performance
No active subjects are currently assigned to your faculty profile.`;
      } else {
        const rows = subs.map(s => {
          const planned = s.totalHoursPlanned || 45;
          const conducted = s.hoursConducted || 0;
          const pct = planned > 0 ? Math.round((conducted / planned) * 100) : 0;
          return `- **${s.name}** (${s.code}): ${conducted}/${planned} hours conducted (**${pct}% syllabus pacing**)`;
        }).join('\n');

        responseText = `### Assigned Class Pacing & Syllabus Coverage
${rows}

### Pacing Benchmark
Standard institutional guideline prescribes completion of at least 70% of course units by Week 10.`;
      }
      break;
    }

    case 'hod_department_summary': {
      const hodCalc = calculateHodDepartmentHealth(context);
      responseText = formatHodHealthResponse(hodCalc);
      calculatedMetrics = hodCalc;
      break;
    }

    case 'hod_students_at_risk':
    case 'hod_attendance_risk':
    case 'hod_academic_risk': {
      const hodCalc = calculateHodDepartmentHealth(context);
      const riskStudents = (context.hod?.studentAttendanceSummaries || [])
        .filter(s => s.percentage < context.threshold)
        .slice(0, 8);

      const rows = riskStudents.map(s =>
        `- **${s.studentName || s.studentId}** (${s.subjectName}): **${s.percentage}% attendance** (${s.attendedClasses}/${s.totalClasses} classes)`
      ).join('\n');

      responseText = `### Department Student Risk Roster (${context.hod?.departmentCode || 'DEPT'})
- **Total Students Below ${context.threshold}% Threshold**: ${hodCalc.highRiskCount}

### Critical Attendance Cases
${rows || '- All department students are currently maintaining attendance above the regulatory threshold.'}

### Department Interventions
- Issue official deficiency notices to guardians.
- Convene class teacher counseling sessions.`;
      calculatedMetrics = { hodCalc, riskStudents };
      break;
    }

    case 'hod_queries_grievances': {
      const qList = context.hod?.queries || [];
      const openQ = qList.filter(q => q.status !== 'resolved');
      const grievances = openQ.filter(q => q.category === 'exam' || q.priority === 'high');

      const rows = openQ.slice(0, 5).map(q =>
        `- **[${q.priority.toUpperCase()}]** ${q.title} *(from ${q.studentName || 'Student'}, ${q.createdAt ? q.createdAt.slice(0, 10) : 'Recent'})*`
      ).join('\n');

      responseText = `### Department Queries & Grievances (${context.hod?.departmentCode || 'DEPT'})
- **Total Inquiries Logged**: ${qList.length}
- **Active Open Tickets**: ${openQ.length}
- **High-Priority Grievances**: ${grievances.length}

### Recent Pending Tickets
${rows || '- No unresolved student queries or grievances pending in the department queue.'}

### SLA Recommendation
University guidelines require all academic evaluation discrepancies to receive timestamped replies within 48 hours.`;
      break;
    }

    case 'admin_institution_summary':
    case 'admin_department_comparison':
    case 'admin_attendance_trends':
    case 'admin_academic_trends':
    case 'admin_mentor_program':
    case 'admin_student_concerns': {
      const adminCalc = calculateAdminInstitutionHealth(context);
      responseText = formatAdminSummaryResponse(adminCalc);
      calculatedMetrics = adminCalc;
      break;
    }

    case 'concept':
    case 'numerical':
    case 'coding':
    case 'career':
    case 'general':
    default: {
      // 3. Authenticated server-side Gemini proxy with Scoped Database Records
      const dept = context.user.departmentCode || context.user.department || 'Engineering';

      // Build grounded academic data snapshot
      let groundedDataSummary = '';
      if (role === 'student' && context.student) {
        groundedDataSummary = `STUDENT REAL DATA:
- Overall Attendance: ${context.student.overallAttendancePct}% (${context.student.totalAttended} attended out of ${context.student.totalConducted} conducted)
- Attendance Safe: ${context.student.isEligible ? 'Yes (>= 75%)' : 'No (< 75%)'}
- Enrolled Subjects: ${context.student.resolvedAttendance.map(s => `${s.subjectName} (${s.subjectCode}): ${s.percentage}% (${s.attendedClasses}/${s.totalClasses})`).join(', ') || 'None'}
- Assessment Scores (CIA): ${context.student.marks.map(m => `${m.subjectName}: ${m.total}%`).join(', ') || 'Pending'}
- Declared Career Goal: ${context.user.mentorshipProfile?.preferredCareerPath || 'Engineering'}
- Declared Short-term Goal: ${context.user.mentorshipProfile?.shortTermGoals || 'Academic growth'}
- Assigned Mentor: ${context.student.mentor ? `${context.student.mentor.name} (${context.student.mentor.department})` : 'Unassigned'}`;
      } else if (role === 'faculty' && context.faculty) {
        groundedDataSummary = `FACULTY REAL DATA:
- Assigned Mentees Count: ${context.faculty.mentees.length}
- Mentee Names: ${context.faculty.mentees.map(m => `${m.name} (${m.regId || 'USN'})`).join(', ') || 'None'}
- Assigned Subjects: ${context.faculty.assignedSubjects.map(s => `${s.name} (${s.code})`).join(', ') || 'None'}`;
      } else if (role === 'hod' && context.hod) {
        groundedDataSummary = `HOD REAL DATA (${context.hod.departmentCode}):
- Department Students: ${context.hod.students.length}
- Department Faculty: ${context.hod.faculty.length}
- Open Queries: ${context.hod.queries.filter(q => q.status !== 'resolved').length}`;
      } else if (role === 'admin' && context.admin) {
        groundedDataSummary = `ADMIN REAL DATA:
- Total Departments: ${context.admin.departments.length}
- Total Students: ${context.admin.totalStudents}
- Total Faculty: ${context.admin.totalFaculty}`;
      }

      const systemPrompt = `You are AcademicCore AI, a senior academic mentor and engineering intelligence assistant.
User Role: ${role.toUpperCase()}
Department: ${dept}
User: ${context.user.name}

GROUNDED REAL DATABASE RECORDS:
${groundedDataSummary}

INSTRUCTIONS:
1. Always ground your answers in the real authenticated records above. Never fabricate numbers or names.
2. If data is not available in the records, clearly explain that it is not available yet instead of guessing.
3. For engineering concepts, teach clearly step by step with fundamental principles, formulas, real-world engineering applications, and step-by-step numerical examples where applicable.
4. For attendance recovery, use the exact formula N = 3*Conducted - 4*Attended for 75% target.
5. Provide actionable, supportive guidance tailored to the user's role. Keep tone respectful, encouraging, and academically rigorous.`;

      const apiResult = await requestAuthenticatedAiAssistant({
        mode: 'intelligence',
        prompt: query,
        systemPrompt,
        history: normalizedHistory
      });

      if (apiResult.ok && apiResult.text) {
        responseText = apiResult.text;
        responseSource = 'live_gemini';
      }

      if (!responseText) {
        responseText = withOfflineAiNotice(
          generateAcademicEngineeringFallback(query, intent, context),
          apiResult.errorMessage
        );
        responseSource = 'offline_fallback';
      }
      break;
    }
  }

  return {
    text: responseText,
    intent,
    suggestedFollowUps: getRoleSuggestedFollowUps(role, intent),
    calculatedMetrics,
    hasRealData: true,
    responseSource
  };
}

/**
 * Suggest contextual follow-up quick prompts based on role and intent
 */
export function getRoleSuggestedFollowUps(role: UserRole, intent?: string): string[] {
  if (role === 'student') {
    if (intent === 'student_attendance' || intent === 'student_attendance_recovery') {
      return [
        'How many classes can I safely miss? 🛡️',
        'What syllabus did I miss? 📚',
        'Make me a 7-day recovery plan 📅',
        'Check my marks and performance 🎯'
      ];
    }
    if (intent === 'student_missed_syllabus') {
      return [
        'Make me a 7-day study recovery plan 📅',
        'What should I prioritize for next exam? 📌',
        'Check my attendance numbers 📊'
      ];
    }
    return [
      'My Attendance status 📊',
      'What syllabus did I miss? 📚',
      'My Marks & performance 🎯',
      'How to reach 75% attendance? ⚡',
      'Explain DC Machine 💡'
    ];
  }

  if (role === 'faculty') {
    return [
      'Students with attendance shortage ⚠️',
      'Show my mentee summary 👥',
      'Assigned class syllabus progress 📚',
      'Students with weak test scores 📉'
    ];
  }

  if (role === 'hod') {
    return [
      'Department health summary 🏥',
      'Students with attendance deficit ⚠️',
      'Major student queries & grievances 📋',
      'Lagging syllabus subjects ⏳'
    ];
  }

  // Admin
  return [
    'Institution-wide attendance summary 📊',
    'Department performance comparison 🏛️',
    'Student query & grievance trends 📋',
    'Active faculty & student counts 👥'
  ];
}

/**
 * Local Engineering Concept / Numerical Fallback
 */
function generateAcademicEngineeringFallback(
  query: string,
  intent: string,
  context: ScopedAcademicContext
): string {
  const lower = query.toLowerCase();

  if (lower.includes('dc machine') || lower.includes('dc motor')) {
    return `### DC Machine Working Principle & Analysis
- **Core Principle**: Electromechanical conversion based on Lorentz Force Law ($\\vec{F} = I(\\vec{L} \\times \\vec{B})$).
- **Back EMF Equation**:
  $$E_b = \\frac{P \\Phi Z N}{60 A}$$
  - $P$ = Number of poles, $\\Phi$ = Flux per pole (Wb), $Z$ = Total armature conductors, $N$ = Speed (RPM), $A$ = Parallel paths.
- **Voltage Balance**: $V = E_b + I_a R_a$.
- **Starting Requirement**: At start ($N = 0 \\Rightarrow E_b = 0$), starter current would be dangerously high ($V/R_a$). Always use an external starter resistance!`;
  }

  if (lower.includes('transformer')) {
    return `### Transformer Working Principle & Transformation Ratio
- **Core Principle**: Mutual electromagnetic induction between primary and secondary coils sharing a high-permeability silicon steel core.
- **EMF Equation**:
  $$E = 4.44 \\cdot f \\cdot N \\cdot \\Phi_m$$
- **Transformation Ratio**:
  $$\\frac{V_2}{V_1} = \\frac{N_2}{N_1} = \\frac{I_1}{I_2} = K$$
- **Maximum Efficiency**: Occurs when variable copper losses ($I^2 R$) equal constant core iron losses ($W_{cu} = W_i$).`;
  }

  if (lower.includes('kirchhoff') || lower.includes('kcl') || lower.includes('kvl')) {
    return `### Kirchhoff's Circuit Laws
1. **Kirchhoff's Current Law (KCL)**:
   $$\\sum I = 0 \\quad \\text{(at any node)}$$
   *Rooted in the Law of Conservation of Electric Charge.*
2. **Kirchhoff's Voltage Law (KVL)**:
   $$\\sum V = 0 \\quad \\text{(in any closed circuit loop)}$$
   *Rooted in the Law of Conservation of Energy.*`;
  }

  if (lower.includes('pid')) {
    return `### PID Controller Explained Simply
A **PID (Proportional–Integral–Derivative)** controller adjusts an output automatically to keep a system at its desired **setpoint**:
- **P (Proportional)**: Reacts to the **current error** ($K_p \\cdot e(t)$) — stronger push when far from target.
- **I (Integral)**: Accumulates **past error** ($K_i \\int e(t)\\,dt$) — eliminates steady-state offset.
- **D (Derivative)**: Predicts **error rate of change** ($K_d \\frac{de}{dt}$) — dampens overshoot and oscillation.`;
  }

  if (lower.includes('outing') || lower.includes('gate pass')) {
    return `### How to Apply for Non-Local Outing (NIT AP)
1. Open **Non-Local Outing** in the left sidebar.
2. Verify your auto-filled USN, hostel block, room number, and contact phone.
3. Fill destination city, full address, reason, transport mode, future departure & return dates, and parent contact details + consent checkbox.
4. Submit to generate a pending request -> once your **Hostel Caretaker** verifies parent consent and digitally signs it, open **View Gate Pass** to show the QR pass at the Main Gate.`;
  }

  if (lower.includes('leave') || lower.includes('medical') || lower.includes('on-duty')) {
    return `### Medical & On-Duty (OD) Leave Workflow
1. Open **Medical & OD Leave** in the student sidebar.
2. Choose category, dates, issuer/organizer, affected course codes, and attach valid PDF/JPG/PNG proof (< 5 MB).
3. Track two-stage review: **Course Faculty recommends** -> **HOD / Admin issues final approval** and syncs attendance credits.`;
  }

  if (lower.includes('complaint') || lower.includes('helpdesk')) {
    return `### Student Complaints & Helpdesk
1. Open **Complaints & Helpdesk** -> choose category (\`Hostel\`, \`Mess\`, \`Wi-Fi / IT\`, \`Classroom / Lab\`, \`Sanitation\`, \`Ragging / Safety\`) and optional **Submit Anonymously** toggle.
2. Track your live \`CMP-YYYY-XXXX\` ticket status, 48-hour SLA progress, rate resolution (1–5★), or reopen if unresolved.`;
  }

  if (lower.includes('biometric') || lower.includes('face')) {
    return `### Biometric Face Attendance Workflow
1. **Students:** Open **Official Profile → Face Recognition**, accept consent, and capture 3 head-pose face samples.
2. **Faculty:** Under **Attendance**, capture/upload class photo evidence, click **Analyze Class Photo** (>= 70% matches suggested Present, rest Absent), manually verify, and approve before committing.`;
  }

  return `### AcademicCore Academic Intelligence
- **Active Role**: **${context.role.toUpperCase()}**
- **Department**: **${context.user.department || context.user.departmentCode || 'Engineering'}**
- **Status**: Live database records synchronized.

Please choose a specific inquiry regarding your attendance, marks, missed syllabus, class risk, or departmental analytics!`;
}
