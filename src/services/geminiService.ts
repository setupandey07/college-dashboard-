import { requestAuthenticatedAiAssistant, withOfflineAiNotice } from './aiApiClient';

export async function askAcademicCopilot(prompt: string, role: string): Promise<string> {
  const apiResult = await requestAuthenticatedAiAssistant({
    mode: 'copilot',
    prompt,
    systemPrompt: `You are the AcademicCore AI Copilot for a college academic management system.
The active user has the role of "${role}".
Respond concisely, professionally, and formatted with clean bullet points or steps when appropriate.`
  });

  if (apiResult.ok && apiResult.text) {
    return apiResult.text;
  }

  const fallbackWithNotice = (text: string) => withOfflineAiNotice(text, apiResult.errorMessage);

  // Graceful intelligent academic fallback
  const lower = prompt.toLowerCase();
  if (lower.includes('attendance') || lower.includes('shortage')) {
    return fallbackWithNotice(`### Attendance & Shortage Management Advisory
- **Statutory Threshold**: University and AICTE norms prescribe a minimum 75% aggregate attendance for exam eligibility.
- **Remedial Action**: For students between 65% and 74%, schedule 4 additional tutorial/remedial contact hours.
- **Official Documentation**: Verify medical certificates and official duty (OD) slips submitted within 7 days of absence.
- **Advisory Dispatch**: Issue formal SMS and email alerts to guardians once attendance dips below 75%.`);
  }

  if (lower.includes('syllabus') || lower.includes('unit')) {
    return fallbackWithNotice(`### Course Syllabus & Contact Hours Advisory
- **Lecture Hour Allocation**: Standard 4-credit course requires 45-50 planned lecture contact hours across 5 units.
- **Pacing Benchmark**: By Week 10 of 14, at least 70% of topics (Units I through IV) should be completed.
- **Remedial Catch-Up**: Conduct zero-hour problem-solving sessions or blended video modules for lagging units.
- **NAAC Audit Alignment**: Ensure course outcome (CO) mapping for every topic is logged in the lesson plan register.`);
  }

  if (lower.includes('cia') || lower.includes('mark') || lower.includes('grade')) {
    return fallbackWithNotice(`### Continuous Internal Assessment (CIA) Best Practices
- **Assessment Rigor**: CIA-1 and CIA-2 should test Bloom's Taxonomy Levels L1 (Remember) through L4 (Analyze).
- **Transparency**: Answer scripts must be distributed to students within 5 working days of exam completion.
- **Re-evaluation SLA**: Address student evaluation discrepancies within 48 hours via the AcademicCore Queries portal.`);
  }

  return fallbackWithNotice(`### AcademicCore Intelligent Assistance
- **Role Perspective**: Operating under **${role.toUpperCase()}** privileges.
- **Workflow Recommendation**: Maintain up-to-date daily session logs, monitor low-attendance warning triggers, and ensure all student grievances receive timestamped replies.
- **Accreditation Readiness**: Keep continuous internal assessment marks and syllabus progress logs in synchronization for automated NAAC/NBA dossier generation.`);
}
