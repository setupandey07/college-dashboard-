import React, { useState } from 'react';
import {
  Sparkles,
  BookOpen,
  Target,
  Heart,
  ShieldCheck,
  CheckCircle2,
  ChevronRight,
  ChevronLeft,
  X,
  GraduationCap,
  Award,
  HelpCircle,
  Lock,
  ArrowRight
} from 'lucide-react';
import { UserProfile, StudentMentorshipProfile } from '../../types';

interface StudentMentorshipOnboardingModalProps {
  currentUser: UserProfile;
  isOpen: boolean;
  onClose: () => void;
  onSave: (profile: StudentMentorshipProfile) => Promise<void>;
  isEditing?: boolean;
}

const CAREER_PATHS = [
  'Software Engineering / SDE',
  'Core Engineering R&D',
  'AI / Machine Learning & Data Science',
  'Cloud Architecture & DevOps',
  'Cybersecurity & Network Security',
  'Embedded Systems & IoT',
  'Higher Studies (GATE / M.Tech / MS)',
  'Product Management / Tech Consulting',
  'Public Sector / Civil Services',
  'Entrepreneurship / Tech Startup'
];

const SKILL_SUGGESTIONS = [
  'Data Structures & Algorithms',
  'Full-Stack Web Development',
  'Python & Machine Learning',
  'System Design',
  'Database Management & SQL',
  'Cloud Services (AWS / GCP)',
  'Embedded C / Microcontrollers',
  'Technical Writing & Research',
  'Aptitude & Problem Solving',
  'Communication & Interview Prep'
];

export const StudentMentorshipOnboardingModal: React.FC<StudentMentorshipOnboardingModalProps> = ({
  currentUser,
  isOpen,
  onClose,
  onSave,
  isEditing = false
}) => {
  const existing = currentUser.mentorshipProfile;

  // Step state (1: Background, 2: Goals, 3: Support, 4: Review)
  const [currentStep, setCurrentStep] = useState<number>(1);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  // Form State: 1. Academic Background
  const [tenthBoard, setTenthBoard] = useState<string>(existing?.tenthBoard || 'CBSE');
  const [tenthPassingYear, setTenthPassingYear] = useState<string>(
    existing?.tenthPassingYear ? String(existing.tenthPassingYear) : '2021'
  );
  const [tenthPercentage, setTenthPercentage] = useState<string>(
    existing?.tenthPercentage ? String(existing.tenthPercentage) : ''
  );
  const [tenthSchoolName, setTenthSchoolName] = useState<string>(existing?.tenthSchoolName || '');

  const [twelfthOrDiplomaType, setTwelfthOrDiplomaType] = useState<'12th' | 'diploma'>(
    existing?.twelfthOrDiplomaType || '12th'
  );
  const [twelfthBoard, setTwelfthBoard] = useState<string>(existing?.twelfthBoard || 'CBSE');
  const [twelfthPassingYear, setTwelfthPassingYear] = useState<string>(
    existing?.twelfthPassingYear ? String(existing.twelfthPassingYear) : '2023'
  );
  const [twelfthStream, setTwelfthStream] = useState<string>(existing?.twelfthStream || 'Science (PCM)');
  const [twelfthPercentage, setTwelfthPercentage] = useState<string>(
    existing?.twelfthPercentage ? String(existing.twelfthPercentage) : ''
  );
  const [diplomaBranch, setDiplomaBranch] = useState<string>(existing?.diplomaBranch || '');

  // Form State: 2. Goals & Interests
  const [shortTermGoals, setShortTermGoals] = useState<string>(
    existing?.shortTermGoals || ''
  );
  const [longTermGoals, setLongTermGoals] = useState<string>(
    existing?.longTermGoals || ''
  );
  const [preferredCareerPath, setPreferredCareerPath] = useState<string>(
    existing?.preferredCareerPath || CAREER_PATHS[0]
  );
  const [skillsToDevelop, setSkillsToDevelop] = useState<string[]>(
    existing?.skillsToDevelop || ['Data Structures & Algorithms', 'Full-Stack Web Development']
  );
  const [academicChallenges, setAcademicChallenges] = useState<string>(
    existing?.academicChallenges || ''
  );

  // Form State: 3. Well-being & Support (Optional)
  const [motivationLevel, setMotivationLevel] = useState<'high' | 'moderate' | 'low'>(
    existing?.motivationLevel || 'high'
  );
  const [academicPressureLevel, setAcademicPressureLevel] = useState<'low' | 'moderate' | 'high'>(
    existing?.academicPressureLevel || 'moderate'
  );
  const [studyHabits, setStudyHabits] = useState<string>(
    existing?.studyHabits || 'Solo self-study in the evenings'
  );
  const [learningDifficulties, setLearningDifficulties] = useState<string>(
    existing?.learningDifficulties || ''
  );
  const [supportRequirements, setSupportRequirements] = useState<string>(
    existing?.supportRequirements || 'Regular one-on-one doubt clarification and career roadmap'
  );

  if (!isOpen) return null;

  const toggleSkill = (skill: string) => {
    if (skillsToDevelop.includes(skill)) {
      setSkillsToDevelop(skillsToDevelop.filter(s => s !== skill));
    } else {
      if (skillsToDevelop.length < 5) {
        setSkillsToDevelop([...skillsToDevelop, skill]);
      }
    }
  };

  const handleFinalSubmit = async () => {
    setIsSubmitting(true);
    try {
      const payload: StudentMentorshipProfile = {
        studentId: currentUser.id,
        updatedAt: new Date().toISOString(),
        completedAt: existing?.completedAt || new Date().toISOString(),
        isOnboardingComplete: true,

        // A. Background
        tenthBoard,
        tenthPassingYear,
        tenthPercentage,
        tenthSchoolName,
        twelfthOrDiplomaType,
        twelfthBoard,
        twelfthPassingYear,
        twelfthStream: twelfthOrDiplomaType === '12th' ? twelfthStream : undefined,
        twelfthPercentage,
        diplomaBranch: twelfthOrDiplomaType === 'diploma' ? diplomaBranch : undefined,

        // Prefilled
        course: 'B.Tech / Engineering',
        department: currentUser.department,
        departmentCode: currentUser.departmentCode,
        semester: currentUser.semester,
        section: currentUser.section,
        currentYear: currentUser.currentAcademicYear || (currentUser.semester ? Math.ceil(currentUser.semester / 2) : 1),

        // B. Goals
        shortTermGoals,
        longTermGoals,
        preferredCareerPath,
        skillsToDevelop,
        academicChallenges,

        // C. Well-being
        motivationLevel,
        academicPressureLevel,
        studyHabits,
        learningDifficulties,
        supportRequirements
      };

      await onSave(payload);
      onClose();
    } catch (err) {
      console.error('Error saving mentorship profile:', err);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
      <div className="bg-white rounded-2xl border border-slate-200 max-w-2xl w-full shadow-2xl overflow-hidden my-auto flex flex-col max-h-[92vh] animate-in fade-in zoom-in-95 duration-200">
        
        {/* Header */}
        <div className="p-4 sm:p-5 bg-gradient-to-r from-emerald-600 via-teal-600 to-emerald-700 text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-white/20 backdrop-blur-xs flex items-center justify-center text-white font-black shadow-inner">
              <Sparkles className="w-5 h-5 text-amber-300" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base sm:text-lg font-bold tracking-tight">
                  {isEditing ? 'Update Mentorship Profile' : 'Personal Mentorship Onboarding'}
                </h2>
                <span className="text-[10px] uppercase font-extrabold px-2 py-0.5 rounded-full bg-white/20 text-emerald-100">
                  Step {currentStep} of 4
                </span>
              </div>
              <p className="text-xs text-emerald-100 mt-0.5">
                {currentStep === 1 && 'Academic background & prior qualifications'}
                {currentStep === 2 && 'Your aspirations, career path & learning goals'}
                {currentStep === 3 && 'Optional well-being & mentor support needs'}
                {currentStep === 4 && 'Review, access control & submission'}
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-1.5 text-white/80 hover:text-white rounded-lg hover:bg-white/10 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Step Progress Indicators */}
        <div className="bg-slate-50 border-b border-slate-200 px-4 py-2 flex items-center justify-between text-xs font-semibold text-slate-500">
          <button
            onClick={() => setCurrentStep(1)}
            className={`flex items-center gap-1.5 transition-colors ${
              currentStep === 1 ? 'text-emerald-700 font-bold' : currentStep > 1 ? 'text-slate-700' : 'text-slate-400'
            }`}
          >
            <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold ${
              currentStep >= 1 ? 'bg-emerald-600 text-white' : 'bg-slate-200 text-slate-600'
            }`}>
              1
            </span>
            <span className="hidden sm:inline">Background</span>
          </button>
          <ChevronRight className="w-3.5 h-3.5 text-slate-300" />

          <button
            onClick={() => setCurrentStep(2)}
            className={`flex items-center gap-1.5 transition-colors ${
              currentStep === 2 ? 'text-emerald-700 font-bold' : currentStep > 2 ? 'text-slate-700' : 'text-slate-400'
            }`}
          >
            <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold ${
              currentStep >= 2 ? 'bg-emerald-600 text-white' : 'bg-slate-200 text-slate-600'
            }`}>
              2
            </span>
            <span className="hidden sm:inline">Goals</span>
          </button>
          <ChevronRight className="w-3.5 h-3.5 text-slate-300" />

          <button
            onClick={() => setCurrentStep(3)}
            className={`flex items-center gap-1.5 transition-colors ${
              currentStep === 3 ? 'text-emerald-700 font-bold' : currentStep > 3 ? 'text-slate-700' : 'text-slate-400'
            }`}
          >
            <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold ${
              currentStep >= 3 ? 'bg-emerald-600 text-white' : 'bg-slate-200 text-slate-600'
            }`}>
              3
            </span>
            <span className="hidden sm:inline">Support</span>
          </button>
          <ChevronRight className="w-3.5 h-3.5 text-slate-300" />

          <button
            onClick={() => setCurrentStep(4)}
            className={`flex items-center gap-1.5 transition-colors ${
              currentStep === 4 ? 'text-emerald-700 font-bold' : 'text-slate-400'
            }`}
          >
            <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold ${
              currentStep === 4 ? 'bg-emerald-600 text-white' : 'bg-slate-200 text-slate-600'
            }`}>
              4
            </span>
            <span className="hidden sm:inline">Review</span>
          </button>
        </div>

        {/* Step Content */}
        <div className="p-4 sm:p-6 overflow-y-auto space-y-5 text-xs flex-1">

          {/* ============================================================= */}
          {/* STEP 1: ACADEMIC BACKGROUND */}
          {/* ============================================================= */}
          {currentStep === 1 && (
            <div className="space-y-4">
              {/* Prefilled Profile Card */}
              <div className="p-3.5 rounded-xl bg-emerald-50/60 border border-emerald-100 flex items-center justify-between">
                <div>
                  <span className="text-[10px] font-bold text-emerald-800 uppercase tracking-wider block">
                    Current Enrolled Program
                  </span>
                  <div className="font-bold text-slate-900 text-sm mt-0.5">
                    {currentUser.department} ({currentUser.departmentCode || 'DEPT'})
                  </div>
                  <div className="text-slate-500 text-[11px] mt-0.5">
                    Year {currentUser.currentAcademicYear || (currentUser.semester ? Math.ceil(currentUser.semester / 2) : 1)}
                    {currentUser.section ? ` • Section ${currentUser.section}` : ''}
                    {currentUser.regId ? ` • USN: ${currentUser.regId}` : ''}
                  </div>
                </div>
                <div className="px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold flex items-center gap-1 shrink-0">
                  <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                  <span>Auto-Synced</span>
                </div>
              </div>

              {/* Class 10th Section */}
              <div className="border border-slate-200 rounded-xl p-4 bg-white space-y-3">
                <div className="flex items-center gap-2">
                  <GraduationCap className="w-4 h-4 text-emerald-600" />
                  <h3 className="font-bold text-slate-900 text-xs uppercase tracking-wide">
                    Class 10 (Secondary) Academic Details
                  </h3>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">Board *</label>
                    <select
                      value={tenthBoard}
                      onChange={(e) => setTenthBoard(e.target.value)}
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-900"
                    >
                      <option value="CBSE">CBSE</option>
                      <option value="ICSE">ICSE</option>
                      <option value="State Board">State Board</option>
                      <option value="Other">Other International / Recognized Board</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">Passing Year *</label>
                    <input
                      type="number"
                      value={tenthPassingYear}
                      onChange={(e) => setTenthPassingYear(e.target.value)}
                      placeholder="e.g. 2021"
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-900"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">Percentage / Marks *</label>
                    <input
                      type="text"
                      value={tenthPercentage}
                      onChange={(e) => setTenthPercentage(e.target.value)}
                      placeholder="e.g. 89.6% or CGPA"
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-900"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">School Name (Optional)</label>
                  <input
                    type="text"
                    value={tenthSchoolName}
                    onChange={(e) => setTenthSchoolName(e.target.value)}
                    placeholder="e.g. St. Xavier's High School"
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-900"
                  />
                </div>
              </div>

              {/* Class 12th or Diploma Section */}
              <div className="border border-slate-200 rounded-xl p-4 bg-white space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Award className="w-4 h-4 text-emerald-600" />
                    <h3 className="font-bold text-slate-900 text-xs uppercase tracking-wide">
                      Higher Secondary / Pre-University / Diploma
                    </h3>
                  </div>

                  <div className="flex items-center gap-1 bg-slate-100 p-0.5 rounded-lg text-[11px] font-bold">
                    <button
                      type="button"
                      onClick={() => setTwelfthOrDiplomaType('12th')}
                      className={`px-2.5 py-0.5 rounded-md transition-all ${
                        twelfthOrDiplomaType === '12th' ? 'bg-white text-emerald-700 shadow-2xs' : 'text-slate-500'
                      }`}
                    >
                      Class 12th
                    </button>
                    <button
                      type="button"
                      onClick={() => setTwelfthOrDiplomaType('diploma')}
                      className={`px-2.5 py-0.5 rounded-md transition-all ${
                        twelfthOrDiplomaType === 'diploma' ? 'bg-white text-emerald-700 shadow-2xs' : 'text-slate-500'
                      }`}
                    >
                      Diploma
                    </button>
                  </div>
                </div>

                {twelfthOrDiplomaType === '12th' ? (
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">Board</label>
                      <select
                        value={twelfthBoard}
                        onChange={(e) => setTwelfthBoard(e.target.value)}
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-900"
                      >
                        <option value="CBSE">CBSE</option>
                        <option value="ISC">ISC</option>
                        <option value="State Board">State Board</option>
                        <option value="Other">Other</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">Stream</label>
                      <select
                        value={twelfthStream}
                        onChange={(e) => setTwelfthStream(e.target.value)}
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-900"
                      >
                        <option value="Science (PCM)">Science (PCM)</option>
                        <option value="Science (PCMB)">Science (PCMB)</option>
                        <option value="Science (PCB)">Science (PCB)</option>
                        <option value="Other">Other Stream</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">Passing Year</label>
                      <input
                        type="number"
                        value={twelfthPassingYear}
                        onChange={(e) => setTwelfthPassingYear(e.target.value)}
                        placeholder="e.g. 2023"
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-900"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">Percentage / Marks</label>
                      <input
                        type="text"
                        value={twelfthPercentage}
                        onChange={(e) => setTwelfthPercentage(e.target.value)}
                        placeholder="e.g. 92.4%"
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-900"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">Diploma Branch</label>
                      <input
                        type="text"
                        value={diplomaBranch}
                        onChange={(e) => setDiplomaBranch(e.target.value)}
                        placeholder="e.g. Diploma in Computer Science"
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">Passing Year</label>
                      <input
                        type="number"
                        value={twelfthPassingYear}
                        onChange={(e) => setTwelfthPassingYear(e.target.value)}
                        placeholder="e.g. 2023"
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">Percentage / CGPA</label>
                      <input
                        type="text"
                        value={twelfthPercentage}
                        onChange={(e) => setTwelfthPercentage(e.target.value)}
                        placeholder="e.g. 84.5% or 8.8 CGPA"
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-900"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ============================================================= */}
          {/* STEP 2: GOALS & INTERESTS */}
          {/* ============================================================= */}
          {currentStep === 2 && (
            <div className="space-y-4">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Preferred Career Direction *
                </label>
                <select
                  value={preferredCareerPath}
                  onChange={(e) => setPreferredCareerPath(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-slate-900 font-medium"
                >
                  {CAREER_PATHS.map((path) => (
                    <option key={path} value={path}>{path}</option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Short-Term Goals (Current Semester) *
                  </label>
                  <textarea
                    rows={3}
                    value={shortTermGoals}
                    onChange={(e) => setShortTermGoals(e.target.value)}
                    placeholder="e.g. Maintain >= 8.5 CGPA, clear all CIA tests with >80%, and complete 1 mini-project."
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-slate-900"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Long-Term Goals (2–4 Years) *
                  </label>
                  <textarea
                    rows={3}
                    value={longTermGoals}
                    onChange={(e) => setLongTermGoals(e.target.value)}
                    placeholder="e.g. Crack campus placement at Tier-1 product firm or pursue GATE for IISc/IIT admissions."
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-slate-900"
                  />
                </div>
              </div>

              {/* Skills to develop */}
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1.5">
                  Skills You Want to Develop (Pick up to 5)
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {SKILL_SUGGESTIONS.map((skill) => {
                    const isSelected = skillsToDevelop.includes(skill);
                    return (
                      <button
                        key={skill}
                        type="button"
                        onClick={() => toggleSkill(skill)}
                        className={`px-2.5 py-1 rounded-full text-[11px] font-medium border transition-all ${
                          isSelected
                            ? 'bg-emerald-600 text-white border-emerald-600 shadow-2xs'
                            : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {isSelected ? '✓ ' : '+ '}{skill}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Academic Challenges */}
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Current Academic Challenges (Optional)
                </label>
                <textarea
                  rows={2}
                  value={academicChallenges}
                  onChange={(e) => setAcademicChallenges(e.target.value)}
                  placeholder="e.g. Difficulty in mathematical derivations, time management balancing lab journals, etc."
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-900"
                />
              </div>
            </div>
          )}

          {/* ============================================================= */}
          {/* STEP 3: PERSONAL WELL-BEING & SUPPORT (OPTIONAL) */}
          {/* ============================================================= */}
          {currentStep === 3 && (
            <div className="space-y-4">
              <div className="p-3 bg-amber-50/70 border border-amber-200 rounded-xl text-amber-900 flex items-start gap-2.5">
                <Heart className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div className="text-[11px] leading-relaxed">
                  <strong>Respectful & Optional</strong>: This section helps your mentor understand how to support you best. You can skip any field or edit it at any time.
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Current Study Motivation Level
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    {(['high', 'moderate', 'low'] as const).map(lvl => (
                      <button
                        key={lvl}
                        type="button"
                        onClick={() => setMotivationLevel(lvl)}
                        className={`py-1.5 rounded-lg border text-center font-bold capitalize transition-all ${
                          motivationLevel === lvl
                            ? 'bg-emerald-600 text-white border-emerald-600 shadow-2xs'
                            : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {lvl}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Academic Pressure / Workload Feel
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    {(['low', 'moderate', 'high'] as const).map(lvl => (
                      <button
                        key={lvl}
                        type="button"
                        onClick={() => setAcademicPressureLevel(lvl)}
                        className={`py-1.5 rounded-lg border text-center font-bold capitalize transition-all ${
                          academicPressureLevel === lvl
                            ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                            : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {lvl}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Preferred Study Habits & Environment
                </label>
                <input
                  type="text"
                  value={studyHabits}
                  onChange={(e) => setStudyHabits(e.target.value)}
                  placeholder="e.g. Solo revision in evening, active group study before tests, library sessions"
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-900"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Difficulties Affecting Your Learning (Optional)
                </label>
                <input
                  type="text"
                  value={learningDifficulties}
                  onChange={(e) => setLearningDifficulties(e.target.value)}
                  placeholder="e.g. Commute delays, difficulty grasping fast lectures, health issues (or leave blank)"
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-900"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  What kind of support would you like from your mentor?
                </label>
                <textarea
                  rows={2}
                  value={supportRequirements}
                  onChange={(e) => setSupportRequirements(e.target.value)}
                  placeholder="e.g. Regular review of attendance, guidance on research papers, exam preparation tips"
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-900"
                />
              </div>
            </div>
          )}

          {/* ============================================================= */}
          {/* STEP 4: REVIEW & PERMISSIONS */}
          {/* ============================================================= */}
          {currentStep === 4 && (
            <div className="space-y-4">
              <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 space-y-3">
                <h3 className="font-bold text-slate-900 text-xs uppercase tracking-wider flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  <span>Summary of Mentorship Profile</span>
                </h3>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <span className="text-[10px] text-slate-400 font-semibold block uppercase">10th Standard</span>
                    <span className="font-bold text-slate-800">{tenthBoard} • {tenthPercentage || 'Not specified'}</span>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-400 font-semibold block uppercase">12th / Diploma</span>
                    <span className="font-bold text-slate-800">{twelfthOrDiplomaType === '12th' ? `${twelfthBoard} (${twelfthStream})` : diplomaBranch} • {twelfthPercentage || 'Not specified'}</span>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-400 font-semibold block uppercase">Career Goal</span>
                    <span className="font-bold text-emerald-800">{preferredCareerPath}</span>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-400 font-semibold block uppercase">Key Skills</span>
                    <span className="font-medium text-slate-700">{skillsToDevelop.join(', ') || 'General Engineering'}</span>
                  </div>
                </div>

                {shortTermGoals && (
                  <div className="pt-2 border-t border-slate-200/80">
                    <span className="text-[10px] text-slate-400 font-semibold block uppercase">Semester Goal</span>
                    <p className="text-slate-700 italic text-[11px] mt-0.5">"{shortTermGoals}"</p>
                  </div>
                )}
              </div>

              {/* Strict Access Control Disclosure */}
              <div className="p-3.5 bg-emerald-50/70 border border-emerald-200 rounded-xl text-xs space-y-2">
                <div className="flex items-center gap-2 font-bold text-emerald-900">
                  <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span>Privacy & Role-Based Access Transparency</span>
                </div>
                <p className="text-slate-700 text-[11px] leading-relaxed">
                  In compliance with institutional privacy standards:
                </p>
                <ul className="list-disc list-inside space-y-1 text-[11px] text-slate-600">
                  <li><strong>Visible to:</strong> Your assigned faculty mentor, your Head of Department ({currentUser.departmentCode || currentUser.department}), and college administration.</li>
                  <li><strong>Private:</strong> This information is strictly hidden from other students and unassigned faculty.</li>
                  <li><strong>Modifiable:</strong> You can edit and refine your responses at any time from your Mentor Insight dashboard.</li>
                </ul>
              </div>
            </div>
          )}
        </div>

        {/* Footer Navigation Buttons */}
        <div className="p-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between shrink-0">
          <div>
            {currentStep > 1 && (
              <button
                type="button"
                onClick={() => setCurrentStep(currentStep - 1)}
                className="px-3.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 text-xs font-semibold flex items-center gap-1 transition-colors"
              >
                <ChevronLeft className="w-4 h-4" />
                <span>Back</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            {currentStep < 4 ? (
              <button
                type="button"
                onClick={() => setCurrentStep(currentStep + 1)}
                className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 transition-colors shadow-2xs"
              >
                <span>Continue</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={handleFinalSubmit}
                disabled={isSubmitting}
                className="px-5 py-2 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white text-xs font-bold flex items-center gap-1.5 transition-all shadow-sm disabled:opacity-50"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{isSubmitting ? 'Saving Profile...' : isEditing ? 'Update Mentorship Profile' : 'Complete & Activate Mentorship'}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
