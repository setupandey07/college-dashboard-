import {
  collection,
  doc,
  getDocs,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  Unsubscribe,
  serverTimestamp,
  query,
  orderBy
} from 'firebase/firestore';
import { db, sanitizeForFirestore } from '../../lib/firebase';
import { handleFirestoreError, OperationType } from '../../lib/errors';
import { AccreditationCycle, AccreditationCriterion, AccreditationEvidence } from '../../types';

const COLLECTION = 'accreditationCycles';

export const FRAMEWORK_PRESETS: Record<string, Omit<AccreditationCriterion, 'id'>[]> = {
  NAAC: [
    {
      code: 'Criterion I',
      title: 'Curricular Aspects',
      description: 'Curriculum design, academic flexibility, curriculum enrichment, and feedback system.',
      weightage: 100,
      department: 'All Departments',
      status: 'pending',
      requiredDocuments: ['Syllabus Copies', 'Feedback Analysis Reports', 'Academic Council Minutes']
    },
    {
      code: 'Criterion II',
      title: 'Teaching-Learning and Evaluation',
      description: 'Student enrollment and profile, student-teacher ratio, teaching-learning process, teacher profile and quality, evaluation process and reforms.',
      weightage: 350,
      department: 'All Departments',
      status: 'pending',
      requiredDocuments: ['Student-Faculty Ratio (SFR)', 'Lesson Plans & Course Files', 'Continuous Internal Assessment Records', 'Mentor-Mentee Interaction Logs']
    },
    {
      code: 'Criterion III',
      title: 'Research, Innovations and Extension',
      description: 'Promotion of research and facilities, resource mobilization, innovation ecosystem, research publications, and awards.',
      weightage: 120,
      department: 'All Departments',
      status: 'pending',
      requiredDocuments: ['Research Publications Dossier', 'Patents & Grants Sanction Letters', 'MoU Agreements with Industry']
    },
    {
      code: 'Criterion IV',
      title: 'Infrastructure and Learning Resources',
      description: 'Physical facilities, library as a learning resource, IT infrastructure, and maintenance of campus facilities.',
      weightage: 100,
      department: 'All Departments',
      status: 'pending',
      requiredDocuments: ['Lab Equipment Asset Registers', 'IT & Computing Infrastructure Inventory', 'Library Holdings & Subscriptions']
    },
    {
      code: 'Criterion V',
      title: 'Student Support and Progression',
      description: 'Student support, student progression, student participation and activities, alumni engagement.',
      weightage: 130,
      department: 'All Departments',
      status: 'pending',
      requiredDocuments: ['Scholarship Disbursements', 'Competitive Exam Coaching Reports', 'Placement & Higher Study Roster', 'Alumni Contributions']
    },
    {
      code: 'Criterion VI',
      title: 'Governance, Leadership and Management',
      description: 'Institutional vision and leadership, strategy development and deployment, faculty empowerment strategies, financial management and resource mobilization, IQAC.',
      weightage: 100,
      department: 'All Departments',
      status: 'pending',
      requiredDocuments: ['Strategic Plan Document', 'IQAC Audit Reports', 'Audited Financial Statements', 'Faculty Development Program Grants']
    },
    {
      code: 'Criterion VII',
      title: 'Institutional Values and Best Practices',
      description: 'Institutional values and social responsibilities, best practices, and institutional distinctiveness.',
      weightage: 100,
      department: 'All Departments',
      status: 'pending',
      requiredDocuments: ['Green Audit Report', 'Energy & Environmental Audit', 'Two Distinct Best Practices Portfolios']
    }
  ],
  NBA: [
    {
      code: 'Criterion 1',
      title: 'Vision, Mission and Program Educational Objectives',
      description: 'State the Vision and Mission of Department and Program, Program Educational Objectives (PEOs).',
      weightage: 60,
      department: 'All Departments',
      status: 'pending',
      requiredDocuments: ['Vision-Mission Approval Minutes', 'PEO Definition & Dissemination Records', 'Stakeholder Involvement Process']
    },
    {
      code: 'Criterion 2',
      title: 'Program Curriculum and Teaching-Learning Processes',
      description: 'Program curriculum structure, teaching-learning processes, initiatives in instruction methods and assessment.',
      weightage: 120,
      department: 'All Departments',
      status: 'pending',
      requiredDocuments: ['Curriculum Alignment Matrix', 'ICT-Enabled Pedagogy Records', 'Continuous Internal Evaluation Guidelines']
    },
    {
      code: 'Criterion 3',
      title: 'Course Outcomes and Program Outcomes',
      description: 'Establish the correlation between the courses and the Program Outcomes (POs) & Program Specific Outcomes (PSOs). Attainment calculations.',
      weightage: 120,
      department: 'All Departments',
      status: 'pending',
      requiredDocuments: ['CO-PO Mapping Matrix for all Courses', 'Direct Assessment Attainment Sheets', 'Indirect Assessment Surveys (Exit Surveys)']
    },
    {
      code: 'Criterion 4',
      title: 'Students’ Performance and Progression',
      description: 'Enrolment ratio, success rate in stipulated period without backlogs, academic performance in examinations, placement and higher studies.',
      weightage: 150,
      department: 'All Departments',
      status: 'pending',
      requiredDocuments: ['Graduation Success Rate Data (Last 3 Batches)', 'Placement Offer Letters', 'GATE / GRE Qualifying Scorecards']
    },
    {
      code: 'Criterion 5',
      title: 'Faculty Information and Contributions',
      description: 'Student-Faculty Ratio (SFR), Faculty Cadre Ratio, Faculty qualifications, retention, innovations in teaching, research publications.',
      weightage: 200,
      department: 'All Departments',
      status: 'pending',
      requiredDocuments: ['SFR Calculation Sheets', 'Faculty Cadre Ratio Verification', 'Ph.D. Certificates', 'FDP Participation Records']
    },
    {
      code: 'Criterion 6',
      title: 'Facilities and Technical Support',
      description: 'Adequacy of classrooms, laboratories, equipment, computing facilities, technical manpower support.',
      weightage: 80,
      department: 'All Departments',
      status: 'pending',
      requiredDocuments: ['Laboratory Equipment Calibration & Service Logs', 'Technical Lab Staff Qualifications', 'Computing Facility Specifications']
    },
    {
      code: 'Criterion 7',
      title: 'Continuous Improvement',
      description: 'Actions taken based on the results of evaluation of each of the POs and PSOs, academic audit feedback.',
      weightage: 50,
      department: 'All Departments',
      status: 'pending',
      requiredDocuments: ['Action Taken Reports on Attainment Shortfalls', 'Academic Advisory Board Minutes', 'Curriculum Revision Justifications']
    }
  ],
  ABET: [
    {
      code: 'Criterion 1',
      title: 'Students',
      description: 'Student performance evaluation, advising, transfer credits, and graduation monitoring.',
      weightage: 100,
      department: 'All Departments',
      status: 'pending',
      requiredDocuments: ['Student Advising Logs', 'Prerequisite Check Verification', 'Transfer Credit Audits']
    },
    {
      code: 'Criterion 2',
      title: 'Program Educational Objectives',
      description: 'Documented, systematically reviewed PEOs consistent with institutional mission.',
      weightage: 100,
      department: 'All Departments',
      status: 'pending',
      requiredDocuments: ['Constituent Survey Records', 'Periodic Review Minutes']
    },
    {
      code: 'Criterion 3',
      title: 'Student Outcomes',
      description: 'Documented student outcomes preparing graduates to attain program educational objectives.',
      weightage: 150,
      department: 'All Departments',
      status: 'pending',
      requiredDocuments: ['Outcome Assessment Rubrics', 'Capstone Design Evaluation Folders']
    },
    {
      code: 'Criterion 4',
      title: 'Continuous Improvement',
      description: 'Documented assessment and evaluation processes used to develop and improve the program.',
      weightage: 150,
      department: 'All Departments',
      status: 'pending',
      requiredDocuments: ['Closed-Loop Action Evidence', 'Faculty Meeting Minutes']
    },
    {
      code: 'Criterion 5',
      title: 'Curriculum & Culminating Major Design',
      description: 'Engineering and computing curriculum requirements, mathematics and basic sciences, capstone design.',
      weightage: 150,
      department: 'All Departments',
      status: 'pending',
      requiredDocuments: ['Culminating Design Reports', 'Course Syllabi with Credit Allocations']
    },
    {
      code: 'Criterion 6',
      title: 'Faculty Qualifications and Competence',
      description: 'Sufficient number of faculty with competence to cover all curricular areas.',
      weightage: 150,
      department: 'All Departments',
      status: 'pending',
      requiredDocuments: ['Faculty Vitae (ABET Format)', 'Professional Licensure and Societies']
    },
    {
      code: 'Criterion 7',
      title: 'Facilities and Institutional Support',
      description: 'Classrooms, offices, laboratories, equipment, computing resources, and financial resources.',
      weightage: 100,
      department: 'All Departments',
      status: 'pending',
      requiredDocuments: ['Lab Space & Safety Equipment Audit', 'Budgetary Allocation Records']
    }
  ]
};

function parseCycleDoc(docSnap: any): AccreditationCycle {
  const data = docSnap.data();
  return {
    id: docSnap.id,
    ...data,
    criteria: data.criteria || [],
    departments: data.departments || ['All Departments']
  } as AccreditationCycle;
}

export function subscribeAccreditationCycles(
  onData: (cycles: AccreditationCycle[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  try {
    const q = query(collection(db, COLLECTION));
    return onSnapshot(
      q,
      (snapshot) => {
        const cycles = snapshot.docs.map(parseCycleDoc);
        cycles.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
        onData(cycles);
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, COLLECTION);
        } catch (err: any) {
          if (onError) onError(err);
        }
      }
    );
  } catch (err: any) {
    if (onError) onError(err);
    return () => {};
  }
}

export async function createAccreditationCycle(
  cycleData: Omit<AccreditationCycle, 'id' | 'createdAt'> & { id?: string }
): Promise<string> {
  const cycleId = cycleData.id || `acc-cycle-${Date.now()}`;
  const path = `${COLLECTION}/${cycleId}`;
  try {
    const docRef = doc(db, COLLECTION, cycleId);
    await setDoc(docRef, sanitizeForFirestore({
      ...cycleData,
      id: cycleId,
      createdAt: new Date().toISOString(),
      updatedAt: serverTimestamp()
    }));
    return cycleId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
    throw error;
  }
}

export async function updateAccreditationCycle(
  cycleId: string,
  data: Partial<AccreditationCycle>
): Promise<void> {
  const path = `${COLLECTION}/${cycleId}`;
  try {
    const docRef = doc(db, COLLECTION, cycleId);
    await updateDoc(docRef, sanitizeForFirestore({
      ...data,
      updatedAt: serverTimestamp()
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
    throw error;
  }
}

export async function deleteAccreditationCycle(cycleId: string): Promise<void> {
  const path = `${COLLECTION}/${cycleId}`;
  try {
    const docRef = doc(db, COLLECTION, cycleId);
    await deleteDoc(docRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
    throw error;
  }
}

export async function updateCriterionInCycle(
  cycleId: string,
  criterionId: string,
  criterionUpdate: Partial<AccreditationCriterion>
): Promise<void> {
  const path = `${COLLECTION}/${cycleId}`;
  try {
    const docRef = doc(db, COLLECTION, cycleId);
    const snap = await getDoc(docRef);
    if (!snap.exists()) {
      throw new Error(`Accreditation cycle ${cycleId} not found.`);
    }

    const currentCycle = parseCycleDoc(snap);
    const updatedCriteria = currentCycle.criteria.map(crit => {
      if (crit.id === criterionId) {
        return { ...crit, ...criterionUpdate };
      }
      return crit;
    });

    await updateDoc(docRef, sanitizeForFirestore({
      criteria: updatedCriteria,
      updatedAt: serverTimestamp()
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
    throw error;
  }
}

export async function addEvidenceToCriterion(
  cycleId: string,
  criterionId: string,
  evidence: AccreditationEvidence
): Promise<void> {
  const path = `${COLLECTION}/${cycleId}`;
  try {
    const docRef = doc(db, COLLECTION, cycleId);
    const snap = await getDoc(docRef);
    if (!snap.exists()) {
      throw new Error(`Accreditation cycle ${cycleId} not found.`);
    }

    const currentCycle = parseCycleDoc(snap);
    const updatedCriteria = currentCycle.criteria.map(crit => {
      if (crit.id === criterionId) {
        const existingEvidence = crit.evidenceFiles || [];
        const filtered = existingEvidence.filter(e => e.id !== evidence.id);
        const nextEvidence = [...filtered, evidence];
        // Do NOT automatically mark as verified just because evidence was uploaded.
        // Transition status from pending to submitted/in_progress for verification review
        const nextStatus = crit.status === 'pending' ? 'submitted' : crit.status;
        return {
          ...crit,
          status: nextStatus,
          evidenceFiles: nextEvidence
        };
      }
      return crit;
    });

    await updateDoc(docRef, sanitizeForFirestore({
      criteria: updatedCriteria,
      updatedAt: serverTimestamp()
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
    throw error;
  }
}

export async function removeEvidenceFromCriterion(
  cycleId: string,
  criterionId: string,
  evidenceId: string
): Promise<void> {
  const path = `${COLLECTION}/${cycleId}`;
  try {
    const docRef = doc(db, COLLECTION, cycleId);
    const snap = await getDoc(docRef);
    if (!snap.exists()) return;

    const currentCycle = parseCycleDoc(snap);
    const updatedCriteria = currentCycle.criteria.map(crit => {
      if (crit.id === criterionId) {
        const existingEvidence = crit.evidenceFiles || [];
        const nextEvidence = existingEvidence.filter(e => e.id !== evidenceId);
        return {
          ...crit,
          evidenceFiles: nextEvidence
        };
      }
      return crit;
    });

    await updateDoc(docRef, sanitizeForFirestore({
      criteria: updatedCriteria,
      updatedAt: serverTimestamp()
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
    throw error;
  }
}

export async function verifyCriterionEvidence(
  cycleId: string,
  criterionId: string,
  evidenceId: string,
  verifierData: {
    status: 'verified' | 'rejected';
    verifierId: string;
    verifierName: string;
    remarks?: string;
  }
): Promise<void> {
  const path = `${COLLECTION}/${cycleId}`;
  try {
    const docRef = doc(db, COLLECTION, cycleId);
    const snap = await getDoc(docRef);
    if (!snap.exists()) return;

    const currentCycle = parseCycleDoc(snap);
    const updatedCriteria = currentCycle.criteria.map(crit => {
      if (crit.id === criterionId) {
        const existingEvidence = crit.evidenceFiles || [];
        const nextEvidence = existingEvidence.map(ev => {
          if (ev.id === evidenceId) {
            return {
              ...ev,
              verificationStatus: verifierData.status,
              verifiedBy: verifierData.verifierId,
              verifiedByName: verifierData.verifierName,
              verifiedAt: new Date().toISOString(),
              verificationRemarks: verifierData.remarks
            };
          }
          return ev;
        });

        // Check if all evidences are verified
        const allVerified = nextEvidence.length > 0 && nextEvidence.every(e => e.verificationStatus === 'verified');
        const nextCritStatus = allVerified ? 'verified' : crit.status;

        return {
          ...crit,
          status: nextCritStatus,
          verifiedBy: allVerified ? verifierData.verifierName : crit.verifiedBy,
          verifiedAt: allVerified ? new Date().toISOString() : crit.verifiedAt,
          evidenceFiles: nextEvidence
        };
      }
      return crit;
    });

    await updateDoc(docRef, sanitizeForFirestore({
      criteria: updatedCriteria,
      updatedAt: serverTimestamp()
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
    throw error;
  }
}
