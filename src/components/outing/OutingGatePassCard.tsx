import React, { useMemo, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  Briefcase,
  Bus,
  Calendar,
  Car,
  Check,
  GraduationCap,
  Info,
  Plane,
  Printer,
  ShieldCheck,
  TrainFront,
  Users,
  X,
} from 'lucide-react';
import { OutingRequest } from '../../types';
import { GateMovementBadge } from './GateMovementBadge';

export interface OutingGatePassCardProps {
  outing: OutingRequest;
  onClose?: () => void;
}

function formatPassDateTime(raw?: string): string {
  if (!raw) return '—';
  const d = new Date(raw);
  if (isNaN(d.getTime())) return raw;
  const datePart = d.toLocaleDateString('en-US', {
    month: 'short',
    day: '2-digit',
    year: 'numeric',
  });
  const timePart = d.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
  return `${datePart} • ${timePart}`;
}

function formatSemesterLabel(sem?: number): string {
  const n = Number(sem);
  if (!n || isNaN(n)) return '—';
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th Semester`;
  switch (n % 10) {
    case 1:
      return `${n}st Semester`;
    case 2:
      return `${n}nd Semester`;
    case 3:
      return `${n}rd Semester`;
    default:
      return `${n}th Semester`;
  }
}

function formatIndianPhone(raw?: string): string {
  if (!raw) return '—';
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 10) {
    return `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`;
  }
  return raw;
}

function getInitials(name?: string): string {
  if (!name) return 'ST';
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return name.slice(0, 2).toUpperCase();
}

const TransportIcon: React.FC<{ mode?: string }> = ({ mode }) => {
  const m = (mode || '').toLowerCase();
  if (m.includes('train')) return <TrainFront className="w-4 h-4 text-[#13294B] shrink-0" />;
  if (m.includes('flight') || m.includes('air')) return <Plane className="w-4 h-4 text-[#13294B] shrink-0" />;
  if (m.includes('car') || m.includes('personal') || m.includes('vehicle')) {
    return <Car className="w-4 h-4 text-[#13294B] shrink-0" />;
  }
  return <Bus className="w-4 h-4 text-[#13294B] shrink-0" />;
};

const NitAndhraCrestSvg: React.FC<{ className?: string; color?: string }> = ({
  className = 'w-12 h-12',
  color = 'currentColor',
}) => (
  <svg viewBox="0 0 100 100" className={className} fill="none" aria-hidden="true">
    <circle cx="50" cy="50" r="46" stroke={color} strokeWidth="2.4" strokeDasharray="3 2" />
    <circle cx="50" cy="50" r="39" stroke={color} strokeWidth="2" />
    <circle cx="50" cy="50" r="31" stroke={color} strokeWidth="1.4" />
    {/* Radiating spoke ticks */}
    {Array.from({ length: 16 }).map((_, idx) => {
      const angle = (idx * 22.5 * Math.PI) / 180;
      const x1 = 50 + Math.cos(angle) * 31;
      const y1 = 50 + Math.sin(angle) * 31;
      const x2 = 50 + Math.cos(angle) * 39;
      const y2 = 50 + Math.sin(angle) * 39;
      return <line key={idx} x1={x1} y1={y1} x2={x2} y2={y2} stroke={color} strokeWidth="1.5" />;
    })}
    {/* Inner temple / knowledge torch motif */}
    <path
      d="M50 25 L54 35 L46 35 Z"
      fill={color}
    />
    <path
      d="M36 62 L64 62 L60 41 L40 41 Z"
      stroke={color}
      strokeWidth="2.2"
      fill="none"
    />
    <line x1="50" y1="36" x2="50" y2="62" stroke={color} strokeWidth="2" />
    <line x1="42" y1="49" x2="58" y2="49" stroke={color} strokeWidth="1.8" />
    <path d="M31 67 Q50 74 69 67" stroke={color} strokeWidth="2" fill="none" />
  </svg>
);

const OfficialStampSvg: React.FC = () => (
  <svg viewBox="0 0 160 160" className="w-28 h-28 sm:w-32 sm:h-32 select-none" aria-label="NIT Andhra Pradesh Official Seal">
    <defs>
      <path id="nitap-seal-top-arc" d="M 24,80 A 56,56 0 1,1 136,80" />
      <path id="nitap-seal-bottom-arc" d="M 24,86 A 56,56 0 0,0 136,86" />
    </defs>
    {/* Concentric blue-ink rings */}
    <circle cx="80" cy="80" r="74" fill="none" stroke="#1E3A8A" strokeWidth="2.4" />
    <circle cx="80" cy="80" r="69" fill="none" stroke="#1E3A8A" strokeWidth="1" />
    <circle cx="80" cy="80" r="45" fill="none" stroke="#1E3A8A" strokeWidth="1.6" />

    {/* Curved top and bottom arc text */}
    <text fill="#1E3A8A" fontSize="11.2" fontWeight="800" letterSpacing="1.3">
      <textPath href="#nitap-seal-top-arc" startOffset="50%" textAnchor="middle">
        NIT ANDHRA PRADESH
      </textPath>
    </text>
    <text fill="#1E3A8A" fontSize="11" fontWeight="800" letterSpacing="1.6">
      <textPath href="#nitap-seal-bottom-arc" startOffset="50%" textAnchor="middle">
        OFFICIAL SEAL
      </textPath>
    </text>

    {/* Side stars */}
    <text x="19" y="85" fill="#1E3A8A" fontSize="12" fontWeight="700">★</text>
    <text x="131" y="85" fill="#1E3A8A" fontSize="12" fontWeight="700">★</text>

    {/* Inner emblem */}
    <g transform="translate(46, 46) scale(0.68)" color="#1E3A8A">
      <NitAndhraCrestSvg className="w-full h-full" color="#1E3A8A" />
    </g>
  </svg>
);

export const OutingGatePassCard: React.FC<OutingGatePassCardProps> = ({ outing, onClose }) => {
  const [photoLoadError, setPhotoLoadError] = useState(false);

  const qrPayload = useMemo(
    () =>
      JSON.stringify({
        passCode: outing.passCode || '',
        studentName: outing.studentName,
        usn: outing.usn,
        destinationCity: outing.destinationCity,
        departureDateTime: outing.departureDateTime,
        expectedReturnDateTime: outing.expectedReturnDateTime,
        status: outing.status,
      }),
    [outing]
  );

  const generatedTimestamp = formatPassDateTime(
    outing.verifiedAt || (typeof outing.updatedAt === 'string' ? outing.updatedAt : '') || outing.createdAt
  );

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="w-full max-w-4xl mx-auto space-y-3">
      {/* Top Modal Action Bar (Excluded from Print) */}
      <div className="no-print print:hidden flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={handlePrint}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold bg-[#13294B] text-white hover:bg-[#1B3A6B] transition-colors shadow-md"
        >
          <Printer className="w-4 h-4" />
          Print / Save PDF
        </button>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Gate Pass"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-white text-slate-700 hover:bg-slate-100 border border-slate-200 transition-colors shadow-md"
          >
            <X className="w-4 h-4" />
            Close
          </button>
        )}
      </div>

      {/* Printable Gate Pass Document */}
      <div className="gate-pass-printable bg-[#F6F9FC] rounded-2xl border border-[#CBD8E8] shadow-2xl overflow-hidden text-slate-800">
        {/* 1. Deep Navy Top Header Banner */}
        <header className="bg-gradient-to-r from-[#112344] via-[#152D55] to-[#112344] text-white px-5 sm:px-7 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <NitAndhraCrestSvg className="w-12 h-12 text-white shrink-0" color="#FFFFFF" />
            <div className="w-px h-10 bg-white/30 shrink-0" />
            <div>
              <h2 className="text-base sm:text-lg font-extrabold tracking-wide leading-tight">
                NIT ANDHRA PRADESH
              </h2>
              <p className="text-xs sm:text-[13px] text-slate-200 font-medium mt-0.5">
                राष्ट्रीय प्रौद्योगिकी संस्थान आंध्र प्रदेश
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3.5 sm:justify-end">
            <div className="hidden sm:block w-px h-10 bg-white/30 shrink-0" />
            <div className="w-10 h-10 rounded-xl bg-white/10 border border-white/15 flex items-center justify-center shrink-0">
              <GraduationCap className="w-6 h-6 text-white" />
            </div>
            <div>
              <p className="text-lg font-extrabold tracking-tight leading-none">AcademicCore</p>
              <p className="text-[11px] text-slate-200 mt-1 tracking-wide">Learn • Track • Achieve</p>
            </div>
          </div>
        </header>

        {/* Main White Inner Body Wrapper */}
        <div className="p-4 sm:p-6 space-y-5 bg-white">
          {/* 2. Sub-Header Banner */}
          <div className="bg-gradient-to-r from-[#13294B] via-[#183460] to-[#13294B] text-white rounded-xl px-4 sm:px-6 py-3.5 flex flex-col sm:flex-row items-center justify-between gap-3 shadow-xs">
            <div className="hidden sm:block w-28" aria-hidden="true" />
            <div className="text-center">
              <h3 className="text-base sm:text-lg font-extrabold tracking-wider uppercase leading-tight">
                NON-LOCAL OUTING GATE PASS
              </h3>
              <p className="text-[11px] sm:text-xs text-slate-200 mt-0.5">
                (Caretaker Verified &amp; Digitally Signed)
              </p>
            </div>
            <div className="sm:w-28 flex justify-end">
              {outing.status === 'approved' ? (
                <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-gradient-to-r from-[#43A047] to-[#2E7D32] text-white text-xs font-extrabold tracking-wider uppercase shadow-sm border border-emerald-300/40">
                  <span className="w-4 h-4 rounded-full bg-white/25 flex items-center justify-center">
                    <Check className="w-2.5 h-2.5 text-white stroke-[3]" />
                  </span>
                  APPROVED
                </span>
              ) : (
                <span
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-extrabold tracking-wider uppercase ${
                    outing.status === 'rejected'
                      ? 'bg-red-600 text-white'
                      : 'bg-amber-500 text-white'
                  }`}
                >
                  {outing.status.toUpperCase()}
                </span>
              )}
            </div>
          </div>

          {/* 3. Student Profile & QR Code Row */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-center pb-5 border-b border-slate-200">
            {/* Left: Portrait Frame */}
            <div className="md:col-span-3 flex justify-center md:justify-start">
              <div className="w-32 h-40 rounded-xl overflow-hidden border border-slate-200 bg-slate-100 shadow-xs flex items-center justify-center shrink-0">
                {outing.studentPhotoUrl && !photoLoadError ? (
                  <img
                    src={outing.studentPhotoUrl}
                    alt={outing.studentName}
                    loading="lazy"
                    decoding="async"
                    onError={() => setPhotoLoadError(true)}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full bg-gradient-to-br from-[#13294B] to-[#274C87] text-white flex flex-col items-center justify-center">
                    <span className="text-2xl font-extrabold tracking-wider">
                      {getInitials(outing.studentName)}
                    </span>
                    <span className="text-[10px] text-slate-200 mt-1 uppercase tracking-widest">
                      Student Photo
                    </span>
                  </div>
                )}
              </div>
            </div>

            {/* Center: Student Details Grid */}
            <div className="md:col-span-6 grid grid-cols-[120px_1fr] gap-y-1.5 gap-x-3 text-[13px] leading-snug">
              <span className="text-slate-600 font-medium">Student Name:</span>
              <span className="font-bold text-slate-900">{outing.studentName}</span>

              <span className="text-slate-600 font-medium">USN:</span>
              <span className="font-semibold text-slate-900 font-mono">{outing.usn}</span>

              <span className="text-slate-600 font-medium">Department:</span>
              <span className="font-medium text-slate-900">{outing.departmentCode}</span>

              <span className="text-slate-600 font-medium">Semester:</span>
              <span className="font-medium text-slate-900">{formatSemesterLabel(outing.semester)}</span>

              <span className="text-slate-600 font-medium">Hostel Block:</span>
              <span className="font-semibold text-slate-900">{outing.hostelBlock}</span>

              <span className="text-slate-600 font-medium">Room Number:</span>
              <span className="font-semibold text-slate-900">{outing.roomNumber}</span>

              <span className="text-slate-600 font-medium">Student Email:</span>
              <span className="font-medium text-slate-900 break-all">{outing.studentEmail}</span>

              <span className="text-slate-600 font-medium">Student Phone:</span>
              <span className="font-medium text-slate-900">{formatIndianPhone(outing.studentPhone)}</span>
            </div>

            {/* Right: QR Code & Pass Code */}
            <div className="md:col-span-3 md:border-l md:border-slate-200 md:pl-5 flex flex-col items-center justify-center text-center space-y-2">
              <div className="p-2 bg-white rounded-xl border border-slate-200 shadow-2xs">
                <QRCodeSVG
                  value={qrPayload}
                  size={122}
                  level="M"
                  bgColor="#FFFFFF"
                  fgColor="#0F172A"
                />
              </div>
              <div className="space-y-1">
                <p className="text-[11px] font-semibold text-slate-500">Pass Code</p>
                <div className="inline-block px-4 py-1 rounded-full bg-[#E3EEFF] border border-[#C6DCFF] text-[#13294B] font-mono text-xs sm:text-[13px] font-extrabold tracking-wide">
                  {outing.passCode || 'PENDING-CODE'}
                </div>
              </div>
            </div>
          </div>

          {/* 4. Outing Details Section */}
          <div className="pb-5 border-b border-slate-200 space-y-3">
            <h4 className="text-sm sm:text-base font-extrabold text-[#13294B] flex items-center gap-2">
              <Briefcase className="w-4 h-4 text-[#13294B]" />
              Outing Details
            </h4>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 md:gap-8 text-[13px]">
              {/* Left Column */}
              <div className="grid grid-cols-[138px_1fr] gap-y-2 gap-x-2 items-start">
                <span className="text-slate-600 font-medium pt-0.5">Outing Type:</span>
                <div>
                  <span className="inline-block px-3.5 py-0.5 rounded-full bg-[#D9E6FF] text-[#1E40AF] text-xs font-bold">
                    Non-Local
                  </span>
                </div>

                <span className="text-slate-600 font-medium">Destination City:</span>
                <span className="font-semibold text-slate-900">{outing.destinationCity}</span>

                <span className="text-slate-600 font-medium">Destination Address:</span>
                <span className="text-slate-800 leading-snug">{outing.destinationAddress}</span>

                <span className="text-slate-600 font-medium">Reason:</span>
                <span className="text-slate-900 font-medium">{outing.reason}</span>
              </div>

              {/* Right Column */}
              <div className="grid grid-cols-[168px_1fr] gap-y-2.5 gap-x-2 items-start md:border-l md:border-slate-200 md:pl-6">
                <span className="text-slate-600 font-medium">Mode of Transport:</span>
                <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900">
                  <TransportIcon mode={outing.modeOfTransport} />
                  {outing.modeOfTransport}
                </span>

                <span className="text-slate-600 font-medium">Departure Date &amp; Time:</span>
                <span className="inline-flex items-center gap-1.5 font-medium text-slate-900">
                  <Calendar className="w-4 h-4 text-[#13294B] shrink-0" />
                  {formatPassDateTime(outing.departureDateTime)}
                </span>

                <span className="text-slate-600 font-medium">Expected Return Date &amp; Time:</span>
                <span className="inline-flex items-center gap-1.5 font-medium text-slate-900">
                  <Calendar className="w-4 h-4 text-[#13294B] shrink-0" />
                  {formatPassDateTime(outing.expectedReturnDateTime)}
                </span>
              </div>
            </div>
          </div>

          {/* 5. Middle 2-Column Row: Parent Information & Verification Details */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pb-5 border-b border-slate-200 text-[13px]">
            {/* Left: Parent Information */}
            <div className="space-y-3">
              <h4 className="text-sm sm:text-base font-extrabold text-[#13294B] flex items-center gap-2">
                <Users className="w-4 h-4 text-[#13294B]" />
                Parent Information
              </h4>
              <div className="grid grid-cols-[125px_1fr] gap-y-2 gap-x-2 items-center">
                <span className="text-slate-600 font-medium">Parent Name:</span>
                <span className="font-semibold text-slate-900">{outing.parentName}</span>

                <span className="text-slate-600 font-medium">Parent Phone:</span>
                <span className="font-medium text-slate-900">{formatIndianPhone(outing.parentPhone)}</span>

                <span className="text-slate-600 font-medium">Parent Informed:</span>
                <div>
                  <span
                    className={`inline-flex items-center gap-1.5 px-3 py-0.5 rounded-full text-xs font-bold ${
                      outing.parentInformedConfirmed
                        ? 'bg-[#D6F5E3] text-[#166534]'
                        : 'bg-red-100 text-red-700'
                    }`}
                  >
                    <span
                      className={`w-3.5 h-3.5 rounded-full flex items-center justify-center ${
                        outing.parentInformedConfirmed ? 'bg-[#22C55E] text-white' : 'bg-red-600 text-white'
                      }`}
                    >
                      <Check className="w-2.5 h-2.5 stroke-[3]" />
                    </span>
                    {outing.parentInformedConfirmed ? 'Yes' : 'No'}
                  </span>
                </div>
              </div>
            </div>

            {/* Right: Verification Details */}
            <div className="space-y-3 md:border-l md:border-slate-200 md:pl-6">
              <h4 className="text-sm sm:text-base font-extrabold text-[#13294B] flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#13294B]" />
                Verification Details
              </h4>
              <div className="grid grid-cols-[100px_1fr] gap-y-2 gap-x-2 items-center">
                <span className="text-slate-600 font-medium">Status:</span>
                <div>
                  <span
                    className={`inline-block px-3.5 py-0.5 rounded-full text-xs font-bold capitalize ${
                      outing.status === 'approved'
                        ? 'bg-[#C8F0DA] text-[#14532D]'
                        : outing.status === 'rejected'
                        ? 'bg-red-100 text-red-800'
                        : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {outing.status === 'approved'
                      ? 'Approved'
                      : outing.status === 'rejected'
                      ? 'Rejected'
                      : 'Pending'}
                  </span>
                </div>

                <span className="text-slate-600 font-medium">Caretaker:</span>
                <span className="font-semibold text-slate-900">
                  {outing.caretakerName ? `${outing.caretakerName} (Caretaker)` : 'Pending Assignment'}
                </span>

                <span className="text-slate-600 font-medium">Verified At:</span>
                <span className="font-medium text-slate-900">{formatPassDateTime(outing.verifiedAt)}</span>

                {(outing.gateStatus || outing.status === 'approved') && (
                  <>
                    <span className="text-slate-600 font-medium">Main Gate:</span>
                    <div>
                      <GateMovementBadge outing={outing} />
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* 6. Bottom 3-Column Row: Signature, Official Seal & Important Instructions */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center pt-1">
            {/* Left: Caretaker Signature */}
            <div className="md:col-span-4 bg-[#EEF3F9] border border-[#DCE5F0] rounded-xl px-4 py-3 text-center flex flex-col items-center justify-center">
              <div className="w-full h-14 flex items-center justify-center border-b border-slate-300 pb-1 mb-2">
                {outing.caretakerSignatureDataUrl ? (
                  <img
                    src={outing.caretakerSignatureDataUrl}
                    alt="Caretaker Digital Signature"
                    loading="lazy"
                    decoding="async"
                    className="max-h-12 object-contain"
                  />
                ) : (
                  <span className="text-xs italic text-slate-400">Digitally Signed</span>
                )}
              </div>
              <p className="text-xs font-extrabold text-slate-900">Caretaker Signature</p>
              <p className="text-xs font-semibold text-slate-800 mt-0.5">
                {outing.caretakerName || 'Authorized Caretaker'}
              </p>
              <p className="text-[11px] text-slate-500">Caretaker, NIT Andhra Pradesh</p>
            </div>

            {/* Center: Circular Official Seal */}
            <div className="md:col-span-3 flex items-center justify-center py-1">
              <OfficialStampSvg />
            </div>

            {/* Right: Important Instructions */}
            <div className="md:col-span-5 bg-[#EEF3F9] border border-[#DCE5F0] rounded-xl px-4 py-3 text-xs space-y-2">
              <p className="font-extrabold text-[#13294B] flex items-center gap-1.5">
                <Info className="w-4 h-4 text-[#13294B] shrink-0" />
                Important Instructions:
              </p>
              <ol className="list-decimal list-inside space-y-1 text-[11.5px] text-slate-700 leading-snug">
                <li>Present this gate pass at the main gate.</li>
                <li>Return to the hostel by the expected time.</li>
                <li>Any change in plan must be informed to the caretaker.</li>
                <li>Misuse of this pass will result in disciplinary action.</li>
              </ol>
            </div>
          </div>
        </div>

        {/* 7. Deep Navy Footer Bar */}
        <footer className="bg-[#13294B] text-white px-5 sm:px-7 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
          <span className="font-semibold tracking-wide text-slate-100">
            AcademicCore &nbsp;|&nbsp; NIT Andhra Pradesh
          </span>
          <span className="text-slate-200 font-medium">Generated on: {generatedTimestamp}</span>
        </footer>
      </div>
    </div>
  );
};
