import React, { useState } from 'react';
import {
  GraduationCap,
  Shield,
  AlertTriangle,
  CheckCircle2,
  Lock,
  RefreshCw,
  ArrowRight,
  Mail,
  User,
  Phone,
  Eye,
  EyeOff,
  UserCheck
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { UserRole } from '../../types';
import {
  sanitizePhoneInput,
  validatePhoneNumber,
  handlePhoneKeyDown
} from '../../lib/phoneValidation';
import { isExactNitAndhraStudentDomain, normalizeEmail } from '../../lib/authHelpers';

export const LoginPage: React.FC = () => {
  const {
    signInWithGoogle,
    signInWithEmail,
    signUpWithEmail,
    simulateIdentityVerification,
    authState,
    authError,
    clearAuthError
  } = useAuth();

  const [activeTab, setActiveTab] = useState<'signin' | 'signup'>('signin');

  // Sign In Form State
  const [signInEmail, setSignInEmail] = useState('');
  const [signInPassword, setSignInPassword] = useState('');
  const [showSignInPassword, setShowSignInPassword] = useState(false);

  // Sign Up Form State
  const [signUpName, setSignUpName] = useState('');
  const [signUpEmail, setSignUpEmail] = useState('');
  const [signUpRole, setSignUpRole] = useState<UserRole>('student');
  const [signUpPhone, setSignUpPhone] = useState('');
  const [signUpPassword, setSignUpPassword] = useState('');
  const [signUpConfirmPassword, setSignUpConfirmPassword] = useState('');
  const [showSignUpPassword, setShowSignUpPassword] = useState(false);

  // Field validation errors
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [localSubmitting, setLocalSubmitting] = useState(false);

  const isBusy = authState === 'SIGNING_IN' || authState === 'VERIFYING_PROFILE' || localSubmitting;

  const handleSignInSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearAuthError();
    const errors: Record<string, string> = {};

    const normEmail = normalizeEmail(signInEmail);
    if (!normEmail) {
      errors.email = 'Please enter your institutional email.';
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normEmail)) {
      errors.email = 'Please enter a valid email address.';
    }

    if (!signInPassword) {
      errors.password = 'Please enter your password.';
    }

    if (Object.keys(errors).length > 0) {
      setFormErrors(errors);
      return;
    }

    setFormErrors({});
    setLocalSubmitting(true);
    try {
      await signInWithEmail(normEmail, signInPassword);
    } finally {
      setLocalSubmitting(false);
    }
  };

  const handleSignUpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearAuthError();
    const errors: Record<string, string> = {};

    const normEmail = normalizeEmail(signUpEmail);
    const trimmedName = signUpName.trim();

    if (!trimmedName) {
      errors.name = 'Please enter your full legal name.';
    }

    if (!normEmail) {
      errors.email = 'Please enter your institutional email.';
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normEmail)) {
      errors.email = 'Please enter a valid email address.';
    } else if (signUpRole === 'student' && !isExactNitAndhraStudentDomain(normEmail)) {
      errors.email = 'Students must use official @student.nitandhra.ac.in domain.';
    }

    // Phone number validation: strictly 10 digits
    const phoneRes = validatePhoneNumber(signUpPhone, 'Phone number', true);
    if (!phoneRes.isValid) {
      errors.phone = 'Please enter a valid phone number.';
    }

    if (!signUpPassword) {
      errors.password = 'Please create a password.';
    } else if (signUpPassword.length < 6) {
      errors.password = 'Password must be at least 6 characters.';
    }

    if (signUpPassword !== signUpConfirmPassword) {
      errors.confirmPassword = 'Passwords do not match.';
    }

    if (Object.keys(errors).length > 0) {
      setFormErrors(errors);
      return;
    }

    setFormErrors({});
    setLocalSubmitting(true);
    try {
      await signUpWithEmail({
        email: normEmail,
        password: signUpPassword,
        name: trimmedName,
        role: signUpRole,
        phone: phoneRes.normalized || signUpPhone
      });
    } finally {
      setLocalSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col justify-between selection:bg-indigo-500 selection:text-white">
      {/* Top Ministry / Institutional Header Strip */}
      <div className="bg-[#0F172A] border-b border-slate-800 text-slate-300 py-1.5 px-4 text-[11px]">
        <div className="max-w-6xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-slate-200">राष्ट्रीय प्रौद्योगिकी संस्थान आंध्र प्रदेश</span>
            <span className="text-slate-600 hidden sm:inline">•</span>
            <span className="text-slate-400 hidden sm:inline">National Institute of Technology Andhra Pradesh</span>
          </div>
          <div className="flex items-center gap-2 text-slate-400">
            <Shield className="w-3 h-3 text-emerald-400" />
            <span className="font-medium">Academic Portal 2025–26</span>
          </div>
        </div>
      </div>

      {/* Main Authentication Container */}
      <div className="flex-1 flex items-center justify-center p-4 sm:p-6 lg:p-8">
        <div className="w-full max-w-md">
          {/* Main Card */}
          <div className="bg-white rounded-xl border border-[#E2E8F0] shadow-sm overflow-hidden">
            {/* Institution Brand Banner */}
            <div className="p-5 sm:p-6 text-center border-b border-[#E2E8F0] bg-[#FAFAFA]">
              <div className="w-12 h-12 mx-auto rounded-xl bg-[#0F172A] text-white flex items-center justify-center mb-3 shadow-xs">
                <GraduationCap className="w-6 h-6 text-[#818CF8]" />
              </div>

              <div className="flex items-center justify-center gap-2">
                <h1 className="text-lg font-bold text-[#0F172A] tracking-tight">
                  Academic<span className="text-[#4F46E5]">Core</span>
                </h1>
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-indigo-50 text-[#4F46E5] border border-indigo-200/60 uppercase">
                  NIT AP
                </span>
              </div>
              <p className="text-xs font-semibold text-slate-600 mt-1">
                College Academic Management & Monitoring System
              </p>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Official Institutional Authentication & Single Sign-On Portal
              </p>
            </div>

            {/* Auth Mode Tabs (Sign In vs Create Account) */}
            <div className="grid grid-cols-2 border-b border-slate-200 bg-slate-50 text-xs font-semibold">
              <button
                type="button"
                onClick={() => {
                  setActiveTab('signin');
                  setFormErrors({});
                  clearAuthError();
                }}
                className={`py-3 text-center transition-all cursor-pointer ${
                  activeTab === 'signin'
                    ? 'bg-white text-indigo-700 border-b-2 border-indigo-600 font-bold shadow-xs'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100/70'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('signup');
                  setFormErrors({});
                  clearAuthError();
                }}
                className={`py-3 text-center transition-all cursor-pointer ${
                  activeTab === 'signup'
                    ? 'bg-white text-indigo-700 border-b-2 border-indigo-600 font-bold shadow-xs'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100/70'
                }`}
              >
                Create Account
              </button>
            </div>

            <div className="p-5 sm:p-6 space-y-4">
              {/* Institutional Authorization Error Card */}
              {authError && (
                <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-900 animate-in fade-in duration-150 space-y-2">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    <div className="space-y-1 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="font-bold text-red-950 text-xs">{authError.title}</p>
                        {authError.operation && (
                          <span className="text-[9px] font-mono uppercase px-1.5 py-0.2 rounded bg-red-200/60 text-red-800 font-semibold">
                            {authError.operation.replace('_', ' ')}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-red-800 leading-relaxed font-normal">
                        {authError.message}
                      </p>
                      {authError.email && (
                        <p className="text-[10px] font-mono text-red-700 bg-red-100/70 px-2 py-0.5 rounded inline-block">
                          Account: {authError.email}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="pt-2 border-t border-red-200/70 flex items-center justify-between text-[11px]">
                    <button
                      type="button"
                      onClick={() => {
                        if (authError.retryAction) {
                          authError.retryAction();
                        } else if (activeTab === 'signin') {
                          handleSignInSubmit({ preventDefault: () => {} } as any);
                        } else {
                          handleSignUpSubmit({ preventDefault: () => {} } as any);
                        }
                      }}
                      disabled={isBusy}
                      className="font-semibold text-indigo-700 hover:text-indigo-900 flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      <ArrowRight className="w-3 h-3" /> Retry
                    </button>
                    <button
                      type="button"
                      onClick={clearAuthError}
                      className="font-medium text-red-700 hover:text-red-900 flex items-center gap-1 underline cursor-pointer"
                    >
                      <RefreshCw className="w-3 h-3" /> Dismiss
                    </button>
                  </div>
                </div>
              )}

              {/* TAB 1: SIGN IN FORM */}
              {activeTab === 'signin' && (
                <form onSubmit={handleSignInSubmit} className="space-y-3.5 text-xs">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Institutional Email Address <span className="text-red-500">*</span>
                    </label>
                    <div className="relative">
                      <Mail className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-3" />
                      <input
                        type="email"
                        required
                        placeholder="e.g. rollnumber@student.nitandhra.ac.in"
                        value={signInEmail}
                        onChange={e => {
                          setSignInEmail(e.target.value);
                          if (formErrors.email) setFormErrors(prev => ({ ...prev, email: '' }));
                        }}
                        className={`w-full pl-9 pr-3 py-2 rounded-lg border bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 font-medium ${
                          formErrors.email
                            ? 'border-red-500 focus:ring-red-500 bg-red-50/20'
                            : 'border-[#CBD5E1] focus:ring-[#4F46E5]'
                        }`}
                      />
                    </div>
                    {formErrors.email && (
                      <p className="text-[11px] text-red-600 mt-1 font-medium">{formErrors.email}</p>
                    )}
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="font-semibold text-slate-700">
                        Password <span className="text-red-500">*</span>
                      </label>
                    </div>
                    <div className="relative">
                      <Lock className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-3" />
                      <input
                        type={showSignInPassword ? 'text' : 'password'}
                        required
                        placeholder="Enter your account password"
                        value={signInPassword}
                        onChange={e => {
                          setSignInPassword(e.target.value);
                          if (formErrors.password) setFormErrors(prev => ({ ...prev, password: '' }));
                        }}
                        className={`w-full pl-9 pr-10 py-2 rounded-lg border bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 font-medium ${
                          formErrors.password
                            ? 'border-red-500 focus:ring-red-500 bg-red-50/20'
                            : 'border-[#CBD5E1] focus:ring-[#4F46E5]'
                        }`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowSignInPassword(!showSignInPassword)}
                        className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-600 cursor-pointer"
                        title={showSignInPassword ? 'Hide password' : 'Show password'}
                      >
                        {showSignInPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                    {formErrors.password && (
                      <p className="text-[11px] text-red-600 mt-1 font-medium">{formErrors.password}</p>
                    )}
                  </div>

                  <button
                    type="submit"
                    disabled={isBusy}
                    className="w-full py-2.5 px-4 rounded-lg bg-[#0F172A] hover:bg-slate-800 text-white font-semibold text-xs transition-all flex items-center justify-center gap-2 shadow-xs cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {isBusy ? (
                      <>
                        <span className="w-3.5 h-3.5 border-2 border-white/20 border-t-white rounded-full animate-spin" />
                        <span>Signing In...</span>
                      </>
                    ) : (
                      <>
                        <span>Sign In with Password</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </>
                    )}
                  </button>
                </form>
              )}

              {/* TAB 2: SIGN UP FORM */}
              {activeTab === 'signup' && (
                <form onSubmit={handleSignUpSubmit} className="space-y-3.5 text-xs">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Full Legal Name <span className="text-red-500">*</span>
                    </label>
                    <div className="relative">
                      <User className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-3" />
                      <input
                        type="text"
                        required
                        placeholder="e.g. Rahul Sharma"
                        value={signUpName}
                        onChange={e => {
                          setSignUpName(e.target.value);
                          if (formErrors.name) setFormErrors(prev => ({ ...prev, name: '' }));
                        }}
                        className={`w-full pl-9 pr-3 py-2 rounded-lg border bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 font-medium ${
                          formErrors.name
                            ? 'border-red-500 focus:ring-red-500 bg-red-50/20'
                            : 'border-[#CBD5E1] focus:ring-[#4F46E5]'
                        }`}
                      />
                    </div>
                    {formErrors.name && (
                      <p className="text-[11px] text-red-600 mt-1 font-medium">{formErrors.name}</p>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Institutional Role <span className="text-red-500">*</span>
                      </label>
                      <select
                        value={signUpRole}
                        onChange={e => setSignUpRole(e.target.value as UserRole)}
                        className="w-full p-2 rounded-lg border border-[#CBD5E1] bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#4F46E5] font-semibold text-xs"
                      >
                        <option value="student">Student (B.Tech)</option>
                        <option value="faculty">Faculty Member</option>
                        <option value="lab_assistant">Technical Lab Assistant</option>
                        <option value="caretaker">Hostel Caretaker</option>
                        <option value="security_guard">Main Gate Security Guard</option>
                        <option value="associate_dean">Associate Dean (SW)</option>
                        <option value="hod">Head of Department (HOD)</option>
                      </select>
                    </div>

                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Contact Phone <span className="text-red-500">*</span>
                      </label>
                      <div className="relative">
                        <Phone className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-3" />
                        <input
                          type="tel"
                          inputMode="numeric"
                          placeholder="9876543210"
                          value={signUpPhone}
                          onChange={e => {
                            setSignUpPhone(sanitizePhoneInput(e.target.value));
                            if (formErrors.phone) setFormErrors(prev => ({ ...prev, phone: '' }));
                          }}
                          onKeyDown={handlePhoneKeyDown}
                          maxLength={10}
                          className={`w-full pl-9 pr-3 py-2 rounded-lg border bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 font-mono font-medium ${
                            formErrors.phone
                              ? 'border-red-500 focus:ring-red-500 bg-red-50/20'
                              : 'border-[#CBD5E1] focus:ring-[#4F46E5]'
                          }`}
                        />
                      </div>
                      {formErrors.phone && (
                        <p className="text-[11px] text-red-600 mt-1 font-medium">{formErrors.phone}</p>
                      )}
                    </div>
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Institutional Email Address <span className="text-red-500">*</span>
                    </label>
                    <div className="relative">
                      <Mail className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-3" />
                      <input
                        type="email"
                        required
                        placeholder={
                          signUpRole === 'student'
                            ? 'rollnumber@student.nitandhra.ac.in'
                            : 'faculty@nitandhra.ac.in'
                        }
                        value={signUpEmail}
                        onChange={e => {
                          setSignUpEmail(e.target.value);
                          if (formErrors.email) setFormErrors(prev => ({ ...prev, email: '' }));
                        }}
                        className={`w-full pl-9 pr-3 py-2 rounded-lg border bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 font-medium ${
                          formErrors.email
                            ? 'border-red-500 focus:ring-red-500 bg-red-50/20'
                            : 'border-[#CBD5E1] focus:ring-[#4F46E5]'
                        }`}
                      />
                    </div>
                    {formErrors.email && (
                      <p className="text-[11px] text-red-600 mt-1 font-medium">{formErrors.email}</p>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Create Password <span className="text-red-500">*</span>
                      </label>
                      <div className="relative">
                        <Lock className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-3" />
                        <input
                          type={showSignUpPassword ? 'text' : 'password'}
                          required
                          placeholder="Min 6 characters"
                          value={signUpPassword}
                          onChange={e => {
                            setSignUpPassword(e.target.value);
                            if (formErrors.password) setFormErrors(prev => ({ ...prev, password: '' }));
                          }}
                          className={`w-full pl-9 pr-8 py-2 rounded-lg border bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 font-medium ${
                            formErrors.password
                              ? 'border-red-500 focus:ring-red-500 bg-red-50/20'
                              : 'border-[#CBD5E1] focus:ring-[#4F46E5]'
                          }`}
                        />
                        <button
                          type="button"
                          onClick={() => setShowSignUpPassword(!showSignUpPassword)}
                          className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600 cursor-pointer"
                        >
                          {showSignUpPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                      {formErrors.password && (
                        <p className="text-[11px] text-red-600 mt-1 font-medium">{formErrors.password}</p>
                      )}
                    </div>

                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Confirm Password <span className="text-red-500">*</span>
                      </label>
                      <div className="relative">
                        <Lock className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-3" />
                        <input
                          type={showSignUpPassword ? 'text' : 'password'}
                          required
                          placeholder="Re-enter password"
                          value={signUpConfirmPassword}
                          onChange={e => {
                            setSignUpConfirmPassword(e.target.value);
                            if (formErrors.confirmPassword) setFormErrors(prev => ({ ...prev, confirmPassword: '' }));
                          }}
                          className={`w-full pl-9 pr-3 py-2 rounded-lg border bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 font-medium ${
                            formErrors.confirmPassword
                              ? 'border-red-500 focus:ring-red-500 bg-red-50/20'
                              : 'border-[#CBD5E1] focus:ring-[#4F46E5]'
                          }`}
                        />
                      </div>
                      {formErrors.confirmPassword && (
                        <p className="text-[11px] text-red-600 mt-1 font-medium">{formErrors.confirmPassword}</p>
                      )}
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={isBusy}
                    className="w-full py-2.5 px-4 rounded-lg bg-[#0F172A] hover:bg-slate-800 text-white font-semibold text-xs transition-all flex items-center justify-center gap-2 shadow-xs cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {isBusy ? (
                      <>
                        <span className="w-3.5 h-3.5 border-2 border-white/20 border-t-white rounded-full animate-spin" />
                        <span>Creating Account...</span>
                      </>
                    ) : (
                      <>
                        <UserCheck className="w-3.5 h-3.5" />
                        <span>Create Account & Setup Profile</span>
                      </>
                    )}
                  </button>
                </form>
              )}

              {/* Divider */}
              <div className="relative flex py-1 items-center">
                <div className="flex-grow border-t border-slate-200" />
                <span className="flex-shrink mx-3 text-[10px] uppercase font-bold text-slate-400 tracking-wider">
                  Or Institutional SSO
                </span>
                <div className="flex-grow border-t border-slate-200" />
              </div>

              {/* Primary Google SSO Login Button */}
              <div>
                <button
                  type="button"
                  onClick={() => signInWithGoogle()}
                  disabled={isBusy}
                  className={`w-full py-2.5 px-4 rounded-lg font-semibold text-xs transition-all flex items-center justify-center gap-3 border shadow-xs ${
                    isBusy
                      ? 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed'
                      : 'bg-white hover:bg-slate-50 border-[#CBD5E1] text-[#0F172A] hover:border-slate-400 active:scale-[0.99] cursor-pointer'
                  }`}
                >
                  {/* Official Google 'G' SVG Logo */}
                  <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24">
                    <path
                      fill="#4285F4"
                      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.66-5.17 3.66-9.17z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.1-6.72-4.93H1.25v3.15C3.26 21.36 7.33 24 12 24z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.28 14.27c-.25-.72-.38-1.49-.38-2.27s.13-1.55.38-2.27V6.58H1.25C.45 8.18 0 10.04 0 12s.45 3.82 1.25 5.42l4.03-3.15z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.33 0 3.26 2.64 1.25 6.58l4.03 3.15c.95-2.83 3.6-4.98 6.72-4.98z"
                    />
                  </svg>
                  <span>
                    {isBusy ? 'Authenticating...' : 'Continue with Google Single Sign-On'}
                  </span>
                </button>
              </div>

              {import.meta.env.DEV && (
                <div className="pt-2">
                  <button
                    type="button"
                    onClick={() => simulateIdentityVerification('pkr02042006@gmail.com', 'u-admin-1', 'Principal & Dean (Admin)')}
                    className="w-full py-2 px-3 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-semibold text-xs transition-all flex items-center justify-center gap-2 shadow-xs cursor-pointer"
                  >
                    <Shield className="w-4 h-4 text-emerald-200" />
                    <span>Quick Launch as Authorized Admin</span>
                  </button>
                </div>
              )}

              {/* Informational Guidance Callout */}
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-600 space-y-1.5">
                <div className="flex items-center gap-1.5 font-bold text-slate-800 text-xs">
                  <Lock className="w-3.5 h-3.5 text-[#4F46E5]" />
                  <span>Institutional Domain Guidelines</span>
                </div>
                <ul className="space-y-1 pl-4 list-disc text-slate-600 text-[11px] leading-relaxed">
                  <li>
                    <strong className="text-slate-800">Students:</strong> Must use official student domain:{' '}
                    <code className="bg-white px-1.5 py-0.2 rounded border border-slate-200 text-indigo-700 font-mono text-[10px]">
                      @student.nitandhra.ac.in
                    </code>
                  </li>
                  <li>
                    <strong className="text-slate-800">Faculty & Administration:</strong> Sign in with your registered institutional account.
                  </li>
                </ul>
              </div>

              {/* Single Sign-On Security Note */}
              <div className="text-center text-[10px] text-slate-400 flex items-center justify-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>Protected by Firebase Authentication & Role Scoped Firestore Access</span>
              </div>
            </div>
          </div>

          {/* Footer note */}
          <div className="mt-6 text-center text-xs text-slate-400 space-y-1">
            <p>Protected Academic Portal • Ministry of Education (MoE)</p>
            <p className="text-[10px] text-slate-400">
              National Institute of Technology Andhra Pradesh • All Rights Reserved
            </p>
          </div>
        </div>
      </div>

      {/* Bottom Legal / Compliance Strip */}
      <div className="border-t border-slate-200 bg-white py-2 px-4 text-center text-[10px] text-slate-500">
        Unauthorized access is strictly prohibited under the Information Technology Act. All sessions are logged and audited.
      </div>
    </div>
  );
};
