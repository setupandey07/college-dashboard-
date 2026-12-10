import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { matchesSearchTokens, SearchSeedProps } from '../../lib/globalSearch';
import { ModuleSearchInput } from '../common/ModuleSearchInput';
import { SearchEmptyState } from '../common/SearchEmptyState';
import {
  AlertTriangle,
  Building2,
  CalendarClock,
  Camera,
  CameraOff,
  CheckCircle2,
  ClipboardList,
  Clock,
  LogIn,
  LogOut,
  MapPin,
  Phone,
  QrCode,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Ticket,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { GateScanLog, OutingRequest } from '../../types';
import {
  findOutingByGatePassCode,
  recordGatePassMovement,
  subscribeActiveCheckedOutOutings,
  subscribeRecentGateScanLogs,
} from '../../services/firestore/outings';
import {
  evaluateGatePassForScan,
  extractGatePassCodeFromQrPayload,
  isOutingOverdueReturn,
} from '../../lib/gatePassVerification';

type OperationsTab = 'checked_out' | 'scan_logs';

interface BarcodeDetectorLike {
  detect: (source: ImageBitmapSource) => Promise<Array<{ rawValue?: string }>>;
}

interface BarcodeDetectorConstructorLike {
  new (options?: { formats?: string[] }): BarcodeDetectorLike;
}

function formatDateTime(raw?: string): string {
  if (!raw) return '—';
  const d = new Date(raw);
  if (isNaN(d.getTime())) return raw;
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

function formatOutingWindow(outing: OutingRequest): { from: string; to: string } {
  const anyOuting = outing as unknown as Record<string, unknown>;
  const rawFrom =
    outing.departureDateTime ||
    (typeof anyOuting.fromDate === 'string'
      ? `${anyOuting.fromDate}${typeof anyOuting.fromTime === 'string' ? `T${anyOuting.fromTime}` : ''}`
      : '');
  const rawTo =
    outing.expectedReturnDateTime ||
    (typeof anyOuting.toDate === 'string'
      ? `${anyOuting.toDate}${typeof anyOuting.toTime === 'string' ? `T${anyOuting.toTime}` : ''}`
      : '');
  return {
    from: formatDateTime(rawFrom),
    to: formatDateTime(rawTo),
  };
}

function isSameLocalCalendarDay(isoString: string, now: Date): boolean {
  const d = new Date(isoString);
  if (isNaN(d.getTime())) return false;
  return (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  );
}

function getGateStatusBadge(outing: OutingRequest) {
  const gateStatus = outing.gateStatus || 'not_departed';
  if (gateStatus === 'checked_in') {
    return {
      label: 'Checked In',
      cls: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    };
  }
  if (gateStatus === 'checked_out') {
    if (isOutingOverdueReturn(outing)) {
      return {
        label: 'Checked Out • Overdue Return',
        cls: 'bg-red-50 text-red-700 border-red-200',
      };
    }
    return {
      label: 'Checked Out',
      cls: 'bg-amber-50 text-amber-800 border-amber-200',
    };
  }
  return {
    label: 'Not Departed',
    cls: 'bg-slate-100 text-slate-700 border-slate-200',
  };
}

export const GateScannerPanel: React.FC<SearchSeedProps> = ({
  initialSearchQuery,
  searchSeedKey,
}) => {
  const { currentUser, firebaseUser, actualRole, isSimulatingRole } = useAuth();

  const [codeInput, setCodeInput] = useState(initialSearchQuery || '');
  const [opsSearch, setOpsSearch] = useState('');
  const deferredOpsSearch = useDeferredValue(opsSearch);
  const [lookingUp, setLookingUp] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [scannedOuting, setScannedOuting] = useState<OutingRequest | null>(null);

  const [gateRemarks, setGateRemarks] = useState('');
  const [isRecording, setIsRecording] = useState(false);
  const [actionBanner, setActionBanner] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const [activeTab, setActiveTab] = useState<OperationsTab>('checked_out');
  const [checkedOutOutings, setCheckedOutOutings] = useState<OutingRequest[]>([]);
  const [recentLogs, setRecentLogs] = useState<GateScanLog[]>([]);
  const [opsError, setOpsError] = useState<string | null>(null);
  const [quickCheckingInId, setQuickCheckingInId] = useState<string | null>(null);

  // Camera BarcodeDetector scanner state
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<number | null>(null);
  const cameraActiveRef = useRef(false);

  const barcodeDetectorCtor =
    typeof window !== 'undefined'
      ? ((window as unknown as { BarcodeDetector?: BarcodeDetectorConstructorLike }).BarcodeDetector ?? null)
      : null;

  const isBarcodeDetectorSupported = Boolean(
    barcodeDetectorCtor && typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia
  );

  const guardUid = firebaseUser?.uid || '';
  const guardName = currentUser?.name || 'Main Gate Security Guard';
  const canMutateGate = !isSimulatingRole && (actualRole === 'security_guard' || actualRole === 'admin') && Boolean(guardUid);

  // Subscribe to live Main Gate operations data
  useEffect(() => {
    const unsubOutings = subscribeActiveCheckedOutOutings(
      (list) => {
        setCheckedOutOutings(list);
        setOpsError(null);
      },
      (err) => {
        setOpsError(err.message || 'Unable to load currently checked-out students.');
      }
    );

    const unsubLogs = subscribeRecentGateScanLogs(
      50,
      (logs) => {
        setRecentLogs(logs);
      },
      (err) => {
        setOpsError((prev) => prev || err.message || 'Unable to load gate scan logs.');
      }
    );

    return () => {
      unsubOutings();
      unsubLogs();
    };
  }, []);

  const stopCamera = useCallback(() => {
    cameraActiveRef.current = false;
    setCameraActive(false);
    if (scanTimerRef.current !== null) {
      window.clearTimeout(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Ignore track stop failures on already-ended streams
        }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  const handleLookupPass = useCallback(async (rawOverride?: string) => {
    const rawValue = (rawOverride ?? codeInput).trim();
    setActionBanner(null);
    setLookupError(null);

    if (!rawValue) {
      setScannedOuting(null);
      setLookupError('Enter or scan a Gate Pass code (e.g. NCG-2026-4782) or QR payload.');
      return;
    }

    const extracted = extractGatePassCodeFromQrPayload(rawValue);
    const searchToken = extracted || rawValue.toUpperCase();

    setLookingUp(true);
    try {
      const found = await findOutingByGatePassCode(searchToken);
      if (!found) {
        setScannedOuting(null);
        setLookupError(`No Gate Pass record found matching "${searchToken}".`);
      } else {
        setScannedOuting(found);
        setGateRemarks('');
      }
    } catch (err: any) {
      setScannedOuting(null);
      setLookupError(err?.message || 'Failed to verify Gate Pass against the database.');
    } finally {
      setLookingUp(false);
    }
  }, [codeInput]);

  const startCameraScanner = async () => {
    setCameraError(null);
    setActionBanner(null);

    if (!isBarcodeDetectorSupported || !barcodeDetectorCtor) {
      setCameraError(
        'Live camera QR scanning via BarcodeDetector is not supported in this browser. Use a USB QR/barcode gun or enter the Pass Code manually.'
      );
      return;
    }

    stopCamera();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      streamRef.current = stream;
      cameraActiveRef.current = true;
      setCameraActive(true);

      const detector = new barcodeDetectorCtor({ formats: ['qr_code'] });

      const attachAndScan = () => {
        if (!cameraActiveRef.current) return;
        const videoEl = videoRef.current;
        if (videoEl && videoEl.srcObject !== stream) {
          videoEl.srcObject = stream;
          void videoEl.play().catch(() => {});
        }

        const tick = async () => {
          if (!cameraActiveRef.current) return;
          const v = videoRef.current;
          if (v && v.readyState >= 2) {
            try {
              const codes = await detector.detect(v);
              const detectedRaw = codes.find((c) => typeof c.rawValue === 'string' && c.rawValue.trim())?.rawValue;
              if (detectedRaw) {
                const normalized = extractGatePassCodeFromQrPayload(detectedRaw) || detectedRaw.trim();
                setCodeInput(normalized);
                stopCamera();
                await handleLookupPass(detectedRaw);
                return;
              }
            } catch {
              // Ignore single-frame detection errors and keep scanning
            }
          }
          if (cameraActiveRef.current) {
            scanTimerRef.current = window.setTimeout(tick, 280);
          }
        };

        scanTimerRef.current = window.setTimeout(tick, 250);
      };

      window.setTimeout(attachAndScan, 50);
    } catch (err: any) {
      stopCamera();
      setCameraError(
        err?.name === 'NotAllowedError'
          ? 'Camera access was denied. Grant permission or use manual / barcode-gun Pass Code entry.'
          : err?.message || 'Unable to start camera scanner. Use manual / barcode-gun entry below.'
      );
    }
  };

  const handleRecordMovement = async (action: 'check_out' | 'check_in') => {
    if (!scannedOuting) return;
    setActionBanner(null);

    if (!canMutateGate) {
      setActionBanner({
        type: 'error',
        message: 'Gate write actions are blocked in Admin role-simulation preview mode.',
      });
      return;
    }

    const targetOuting = scannedOuting;
    const prevActive = checkedOutOutings;
    const nowIso = new Date().toISOString();
    const remarksText = gateRemarks.trim() || undefined;
    const optimisticOuting: OutingRequest = {
      ...targetOuting,
      gateStatus: action === 'check_out' ? 'checked_out' : 'checked_in',
      ...(action === 'check_out'
        ? { checkedOutAt: nowIso, checkedOutByUid: guardUid, checkedOutByName: guardName }
        : { checkedInAt: nowIso, checkedInByUid: guardUid, checkedInByName: guardName }),
      ...(remarksText ? { gateRemarks: remarksText } : {})
    };

    // Optimistic UI update immediately on click
    setScannedOuting(optimisticOuting);
    setCheckedOutOutings((prev) =>
      action === 'check_out'
        ? [optimisticOuting, ...prev.filter((o) => o.id !== targetOuting.id)]
        : prev.filter((o) => o.id !== targetOuting.id)
    );
    setGateRemarks('');
    setActionBanner({
      type: 'success',
      message:
        action === 'check_out'
          ? `Main Gate Check-Out recorded for ${targetOuting.studentName} (${targetOuting.usn}).`
          : `Return Check-In recorded for ${targetOuting.studentName} (${targetOuting.usn}).`,
    });

    setIsRecording(true);
    try {
      await recordGatePassMovement(
        targetOuting.id,
        action,
        { uid: guardUid, name: guardName },
        remarksText
      );
    } catch (err: any) {
      setScannedOuting(targetOuting);
      setCheckedOutOutings(prevActive);
      setActionBanner({
        type: 'error',
        message: err?.message || 'Failed to record Main Gate movement. Reverted.',
      });
    } finally {
      setIsRecording(false);
    }
  };

  const handleQuickCheckIn = async (outing: OutingRequest) => {
    setActionBanner(null);
    if (!canMutateGate) {
      setActionBanner({
        type: 'error',
        message: 'Gate check-in writes are blocked in Admin role-simulation preview mode.',
      });
      return;
    }

    const prevActive = checkedOutOutings;
    const prevScanned = scannedOuting;
    const nowIso = new Date().toISOString();

    setCheckedOutOutings((prev) => prev.filter((o) => o.id !== outing.id));
    if (scannedOuting?.id === outing.id) {
      setScannedOuting({
        ...scannedOuting,
        gateStatus: 'checked_in',
        checkedInAt: nowIso,
        checkedInByUid: guardUid,
        checkedInByName: guardName
      });
    }
    setActionBanner({
      type: 'success',
      message: `Return Check-In recorded for ${outing.studentName} (${outing.usn}).`,
    });

    setQuickCheckingInId(outing.id);
    try {
      await recordGatePassMovement(
        outing.id,
        'check_in',
        { uid: guardUid, name: guardName },
        'Quick check-in from Main Gate Active Out-of-Campus list'
      );
    } catch (err: any) {
      setCheckedOutOutings(prevActive);
      setScannedOuting(prevScanned);
      setActionBanner({
        type: 'error',
        message: err?.message || 'Failed to record return check-in. Reverted.',
      });
    } finally {
      setQuickCheckingInId(null);
    }
  };

  useEffect(() => {
    if (initialSearchQuery && searchSeedKey) {
      setCodeInput(initialSearchQuery);
      setOpsSearch(initialSearchQuery);
    }
  }, [initialSearchQuery, searchSeedKey]);

  const filteredCheckedOut = useMemo(
    () =>
      checkedOutOutings.filter((item) =>
        matchesSearchTokens(deferredOpsSearch, [
          item.studentName,
          item.usn,
          item.passCode,
          item.hostelBlock,
          item.destinationCity,
        ])
      ),
    [checkedOutOutings, deferredOpsSearch]
  );

  const filteredRecentLogs = useMemo(
    () =>
      recentLogs.filter((log) =>
        matchesSearchTokens(deferredOpsSearch, [
          log.gatePassCode,
          log.studentName,
          log.usn,
          log.hostelBlock,
          log.guardName,
          log.action,
          log.remarks,
        ])
      ),
    [recentLogs, deferredOpsSearch]
  );

  const kpis = useMemo(() => {
    const now = new Date();
    const overdueCount = checkedOutOutings.filter((o) => isOutingOverdueReturn(o, now.toISOString())).length;
    const todayCheckOuts = recentLogs.filter(
      (l) => l.action === 'check_out' && isSameLocalCalendarDay(l.scannedAt, now)
    ).length;
    const todayCheckIns = recentLogs.filter(
      (l) => l.action === 'check_in' && isSameLocalCalendarDay(l.scannedAt, now)
    ).length;
    return {
      currentlyOut: checkedOutOutings.length,
      overdueReturns: overdueCount,
      todayCheckOuts,
      todayCheckIns,
    };
  }, [checkedOutOutings, recentLogs]);

  const evaluation = useMemo(
    () => (scannedOuting ? evaluateGatePassForScan(scannedOuting) : null),
    [scannedOuting]
  );

  const anyScanned = scannedOuting as (OutingRequest & { gatePassCode?: string; approvedByName?: string }) | null;
  const scannedCodeDisplay = anyScanned?.passCode || anyScanned?.gatePassCode || '—';
  const scannedApproverDisplay = anyScanned?.approvedByName || anyScanned?.caretakerName || 'Hostel Caretaker';
  const scannedWindow = scannedOuting ? formatOutingWindow(scannedOuting) : null;
  const scannedGateBadge = scannedOuting ? getGateStatusBadge(scannedOuting) : null;

  return (
    <div className="space-y-6">
      {/* Header Card */}
      <div className="bg-white rounded-2xl border border-[#DCE8E0] p-6 shadow-xs flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold">
            <QrCode className="w-3.5 h-3.5" />
            NIT Andhra Pradesh Main Gate Security Terminal
          </div>
          <h1 className="text-xl font-bold text-[#14382C] tracking-tight">
            Main Gate QR Scanner &amp; Entry/Exit Registry
          </h1>
          <p className="text-xs text-slate-500">
            Verify Caretaker-signed Gate Passes, log main-gate departures and returns, and monitor overdue hostel returns in real time.
          </p>
        </div>
        <div className="text-xs text-slate-500 bg-[#F4F8F5] border border-[#DCE8E0] rounded-xl px-4 py-2.5">
          On-Duty Guard: <strong className="text-[#14382C]">{guardName}</strong>
        </div>
      </div>

      {/* Admin Simulation Safety Notice */}
      {isSimulatingRole && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex items-start gap-3 text-xs text-amber-900 shadow-xs">
          <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-bold">Admin Role-Simulation Preview Mode</p>
            <p className="text-amber-800">
              You can verify Gate Pass codes and inspect live gate logs safely. Recording Check-Out and Check-In movements is locked while simulating roles.
            </p>
          </div>
        </div>
      )}

      {actionBanner && (
        <div
          className={`rounded-xl p-3.5 flex items-center justify-between gap-3 text-xs border ${
            actionBanner.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          <span className="inline-flex items-center gap-2 font-medium">
            {actionBanner.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
            )}
            {actionBanner.message}
          </span>
          <button
            type="button"
            onClick={() => setActionBanner(null)}
            className="font-semibold underline hover:opacity-80"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-[#DCE8E0] p-4 shadow-xs">
          <span className="text-[11px] font-semibold text-amber-700 uppercase tracking-wide flex items-center gap-1.5">
            <LogOut className="w-3.5 h-3.5" /> Currently Out of Campus
          </span>
          <p className="text-2xl font-bold text-[#14382C] mt-1">{kpis.currentlyOut}</p>
        </div>
        <div className="bg-white rounded-2xl border border-[#DCE8E0] p-4 shadow-xs">
          <span className="text-[11px] font-semibold text-red-700 uppercase tracking-wide flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5" /> Overdue Returns
          </span>
          <p className="text-2xl font-bold text-red-700 mt-1">{kpis.overdueReturns}</p>
        </div>
        <div className="bg-white rounded-2xl border border-[#DCE8E0] p-4 shadow-xs">
          <span className="text-[11px] font-semibold text-blue-700 uppercase tracking-wide flex items-center gap-1.5">
            <Ticket className="w-3.5 h-3.5" /> Today&apos;s Check-Outs
          </span>
          <p className="text-2xl font-bold text-[#14382C] mt-1">{kpis.todayCheckOuts}</p>
        </div>
        <div className="bg-white rounded-2xl border border-[#DCE8E0] p-4 shadow-xs">
          <span className="text-[11px] font-semibold text-emerald-700 uppercase tracking-wide flex items-center gap-1.5">
            <LogIn className="w-3.5 h-3.5" /> Today&apos;s Check-Ins
          </span>
          <p className="text-2xl font-bold text-[#14382C] mt-1">{kpis.todayCheckIns}</p>
        </div>
      </div>

      {/* Scanner & Verified Gate Pass Verification Row */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Scanner & Gate Pass Lookup Card */}
        <div className="xl:col-span-5 bg-white rounded-2xl border border-[#DCE8E0] p-5 shadow-xs space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-sm font-bold text-[#14382C] flex items-center gap-2">
                <QrCode className="w-4 h-4 text-emerald-700" />
                Scan or Enter Gate Pass
              </h2>
              <p className="text-[11px] text-slate-500">
                Supports USB barcode/QR guns, raw QR JSON, or pass code (e.g. NCG-2026-4782)
              </p>
            </div>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleLookupPass();
            }}
            className="space-y-3"
          >
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Gate Pass Code / Scanned QR Payload
              </label>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={codeInput}
                    onChange={(e) => setCodeInput(e.target.value)}
                    placeholder="NCG-2026-4782 or scan QR..."
                    className="w-full pl-9 pr-3 py-2.5 text-xs font-mono bg-[#F4F8F5] border border-[#DCE8E0] rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
                  />
                </div>
                <button
                  type="submit"
                  disabled={lookingUp}
                  className="px-4 py-2.5 rounded-xl text-xs font-bold bg-[#14382C] text-white hover:bg-[#1B4D3D] disabled:opacity-50 transition-colors inline-flex items-center gap-1.5 shrink-0"
                >
                  {lookingUp ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      Verifying...
                    </>
                  ) : (
                    <>
                      <ShieldCheck className="w-3.5 h-3.5" />
                      Verify Pass
                    </>
                  )}
                </button>
              </div>
            </div>
          </form>

          {/* Live Camera QR Scanner Toggle */}
          <div className="pt-2 border-t border-slate-100 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-700">Live Camera QR Scanner</span>
              <button
                type="button"
                onClick={cameraActive ? stopCamera : startCameraScanner}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-colors ${
                  cameraActive
                    ? 'bg-red-600 text-white hover:bg-red-700'
                    : 'bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100'
                }`}
              >
                {cameraActive ? (
                  <>
                    <CameraOff className="w-3.5 h-3.5" />
                    Stop Camera
                  </>
                ) : (
                  <>
                    <Camera className="w-3.5 h-3.5" />
                    Start Camera Scan
                  </>
                )}
              </button>
            </div>

            {!isBarcodeDetectorSupported && (
              <p className="text-[11px] text-slate-500 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2">
                Browser <code>BarcodeDetector</code> is unavailable on this device/browser. Handheld USB QR/barcode scanners and manual Pass Code lookup above work at full speed.
              </p>
            )}

            {cameraError && (
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-[11px] text-amber-800 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                <span>{cameraError}</span>
              </div>
            )}

            {cameraActive && (
              <div className="relative rounded-xl overflow-hidden border-2 border-emerald-500 bg-slate-950 aspect-video">
                <video ref={videoRef} playsInline muted className="w-full h-full object-cover" />
                <div className="absolute inset-x-0 bottom-0 bg-slate-950/75 text-white text-[11px] px-3 py-1.5 flex items-center justify-between">
                  <span>Point camera at student&apos;s Gate Pass QR code...</span>
                  <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                </div>
              </div>
            )}
          </div>

          {lookupError && (
            <div className="bg-red-50 border border-red-200 rounded-xl p-3.5 text-xs text-red-700 flex items-start gap-2">
              <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{lookupError}</span>
            </div>
          )}
        </div>

        {/* Right: Verified Gate Pass Action Card */}
        <div className="xl:col-span-7 bg-white rounded-2xl border border-[#DCE8E0] p-5 shadow-xs">
          {!scannedOuting || !evaluation ? (
            <div className="py-14 text-center space-y-2.5">
              <div className="w-12 h-12 rounded-2xl bg-[#F4F8F5] border border-[#DCE8E0] text-[#3D6052] flex items-center justify-center mx-auto">
                <UserCheck className="w-6 h-6" />
              </div>
              <h3 className="text-sm font-bold text-[#14382C]">Awaiting Gate Pass Scan</h3>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                Scan a student&apos;s QR code or enter their Gate Pass code to inspect Caretaker authorization, approved travel window, and record Main Gate Check-Out or Check-In.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Top Pass Header */}
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-extrabold text-[#14382C] bg-[#EBF3EE] px-2.5 py-0.5 rounded-lg border border-[#D0E2D6]">
                      {scannedCodeDisplay}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                        scannedOuting.status === 'approved'
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                          : scannedOuting.status === 'rejected'
                          ? 'bg-red-50 text-red-700 border-red-200'
                          : 'bg-amber-50 text-amber-800 border-amber-200'
                      }`}
                    >
                      <ShieldCheck className="w-3 h-3" />
                      Caretaker: {scannedApproverDisplay} ({scannedOuting.status.toUpperCase()})
                    </span>
                    {scannedGateBadge && (
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${scannedGateBadge.cls}`}
                      >
                        {scannedGateBadge.label}
                      </span>
                    )}
                  </div>
                  <h2 className="text-lg font-bold text-slate-900 mt-2">
                    {scannedOuting.studentName}{' '}
                    <span className="font-mono text-xs font-semibold text-slate-500">({scannedOuting.usn})</span>
                  </h2>
                </div>
              </div>

              {/* Warnings & Validation Alerts */}
              {!evaluation.valid && evaluation.reason && (
                <div
                  className={`rounded-xl p-3.5 border text-xs flex items-start gap-2.5 ${
                    evaluation.isAlreadyCompleted
                      ? 'bg-slate-100 border-slate-300 text-slate-800'
                      : 'bg-red-50 border-red-200 text-red-800'
                  }`}
                >
                  <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-bold">
                      {evaluation.isAlreadyCompleted ? 'Gate Pass Already Completed' : 'Gate Pass Blocked'}
                    </p>
                    <p className="mt-0.5">{evaluation.reason}</p>
                  </div>
                </div>
              )}

              {evaluation.isOverdueReturn && (
                <div className="rounded-xl p-3.5 bg-red-50 border border-red-200 text-red-800 text-xs flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                  <div>
                    <p className="font-bold">Overdue Return Alert</p>
                    <p className="mt-0.5">
                      Student is returning past the approved deadline ({scannedWindow?.to}). Record check-in and add remarks if needed.
                    </p>
                  </div>
                </div>
              )}

              {evaluation.isEarlyDeparture && (
                <div className="rounded-xl p-3.5 bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-start gap-2.5">
                  <Clock className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                  <div>
                    <p className="font-bold">Early Departure Notice</p>
                    <p className="mt-0.5">
                      Current time is earlier than the approved departure time ({scannedWindow?.from}). Verify before releasing at the gate.
                    </p>
                  </div>
                </div>
              )}

              {evaluation.isExpiredWindow && (
                <div className="rounded-xl p-3.5 bg-red-50 border border-red-200 text-red-800 text-xs flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                  <div>
                    <p className="font-bold">Outing Window Expired</p>
                    <p className="mt-0.5">
                      The approved return window ({scannedWindow?.to}) has already passed before checkout. Escalate to the Hostel Caretaker if required.
                    </p>
                  </div>
                </div>
              )}

              {/* Student & Travel Metadata Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-[#F8FBF9] border border-[#DCE8E0] rounded-xl p-4">
                <div className="space-y-1.5">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-[#3D6052]">Student Identity</p>
                  <p className="text-slate-700 flex items-center gap-1.5">
                    <Building2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                    <span>
                      <strong>{scannedOuting.departmentCode}</strong> • Hostel{' '}
                      <strong>{scannedOuting.hostelBlock}</strong>, Room <strong>{scannedOuting.roomNumber}</strong>
                    </span>
                  </p>
                  <p className="text-slate-700 flex items-center gap-1.5">
                    <Phone className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                    <span>{scannedOuting.studentPhone || '—'}</span>
                  </p>
                </div>

                <div className="space-y-1.5">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-[#3D6052]">Destination &amp; Window</p>
                  <p className="text-slate-700 flex items-start gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-emerald-700 shrink-0 mt-0.5" />
                    <span>
                      <strong>{scannedOuting.destinationCity}</strong>
                      {scannedOuting.destinationAddress ? ` — ${scannedOuting.destinationAddress}` : ''}
                    </span>
                  </p>
                  <p className="text-slate-700 flex items-start gap-1.5">
                    <CalendarClock className="w-3.5 h-3.5 text-emerald-700 shrink-0 mt-0.5" />
                    <span>
                      {scannedWindow?.from} → {scannedWindow?.to}
                    </span>
                  </p>
                </div>
              </div>

              {(scannedOuting.checkedOutAt || scannedOuting.checkedInAt) && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  {scannedOuting.checkedOutAt && (
                    <div className="rounded-xl bg-amber-50/70 border border-amber-200 px-3.5 py-2.5">
                      <span className="text-[11px] font-semibold text-amber-800 block">Checked Out At</span>
                      <span className="font-bold text-slate-900">{formatDateTime(scannedOuting.checkedOutAt)}</span>
                      {scannedOuting.checkedOutByName && (
                        <span className="text-[11px] text-slate-600 block">
                          Guard: {scannedOuting.checkedOutByName}
                        </span>
                      )}
                    </div>
                  )}
                  {scannedOuting.checkedInAt && (
                    <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 px-3.5 py-2.5">
                      <span className="text-[11px] font-semibold text-emerald-800 block">Checked In At</span>
                      <span className="font-bold text-slate-900">{formatDateTime(scannedOuting.checkedInAt)}</span>
                      {scannedOuting.checkedInByName && (
                        <span className="text-[11px] text-slate-600 block">
                          Guard: {scannedOuting.checkedInByName}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Gate Remarks & Primary Action */}
              {evaluation.valid && evaluation.nextAction && (
                <div className="pt-2 border-t border-slate-100 space-y-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Gate Remarks <span className="text-slate-400 font-normal">(optional)</span>
                    </label>
                    <input
                      type="text"
                      value={gateRemarks}
                      onChange={(e) => setGateRemarks(e.target.value)}
                      maxLength={240}
                      placeholder="e.g. Verified student ID card at main gate..."
                      disabled={!canMutateGate || isRecording}
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700 disabled:bg-slate-100"
                    />
                  </div>

                  <div className="flex justify-end">
                    {evaluation.nextAction === 'check_out' ? (
                      <button
                        type="button"
                        disabled={!canMutateGate || isRecording}
                        onClick={() => handleRecordMovement('check_out')}
                        className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-bold bg-[#14382C] text-white hover:bg-[#1B4D3D] disabled:opacity-50 disabled:cursor-not-allowed transition-colors shadow-xs"
                      >
                        <LogOut className="w-4 h-4" />
                        {isRecording ? 'Recording Check-Out...' : 'Confirm Main Gate Check-Out'}
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={!canMutateGate || isRecording}
                        onClick={() => handleRecordMovement('check_in')}
                        className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-bold bg-emerald-700 text-white hover:bg-emerald-800 disabled:opacity-50 disabled:cursor-not-allowed transition-colors shadow-xs"
                      >
                        <LogIn className="w-4 h-4" />
                        {isRecording ? 'Recording Check-In...' : 'Confirm Return Check-In'}
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Live Operations Tabs */}
      <div className="bg-white rounded-2xl border border-[#DCE8E0] shadow-xs overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#DCE8E0] flex flex-wrap items-center justify-between gap-3 bg-[#F8FBF9]">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveTab('checked_out')}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-colors inline-flex items-center gap-1.5 ${
                activeTab === 'checked_out'
                  ? 'bg-[#14382C] text-white'
                  : 'bg-white text-[#3D6052] border border-[#DCE8E0] hover:bg-[#EBF3EE]'
              }`}
            >
              <LogOut className="w-3.5 h-3.5" />
              Currently Out of Campus ({filteredCheckedOut.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('scan_logs')}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-colors inline-flex items-center gap-1.5 ${
                activeTab === 'scan_logs'
                  ? 'bg-[#14382C] text-white'
                  : 'bg-white text-[#3D6052] border border-[#DCE8E0] hover:bg-[#EBF3EE]'
              }`}
            >
              <ClipboardList className="w-3.5 h-3.5" />
              Recent Gate Scan Audit Log ({filteredRecentLogs.length})
            </button>
          </div>
          <ModuleSearchInput
            value={opsSearch}
            onChange={setOpsSearch}
            placeholder="Filter logs by pass code, student, USN, or guard..."
            className="w-full sm:w-72"
          />
        </div>

        {opsError && (
          <div className="m-4 bg-red-50 border border-red-200 rounded-xl p-3 text-xs text-red-700 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{opsError}</span>
          </div>
        )}

        {activeTab === 'checked_out' ? (
          filteredCheckedOut.length === 0 ? (
            opsSearch.trim() ? (
              <div className="p-6">
                <SearchEmptyState
                  query={opsSearch}
                  onClear={() => setOpsSearch('')}
                  contextLabel="out-of-campus passes"
                />
              </div>
            ) : (
            <div className="py-12 text-center space-y-1.5 px-4">
              <CheckCircle2 className="w-8 h-8 text-emerald-300 mx-auto" />
              <p className="text-xs font-semibold text-slate-600">No students are currently checked out of campus</p>
              <p className="text-[11px] text-slate-400">
                Students checked out at the main gate will appear here until their return check-in is logged.
              </p>
            </div>
            )
          ) : (
            <div className="divide-y divide-slate-100">
              {filteredCheckedOut.map((item) => {
                const overdue = isOutingOverdueReturn(item);
                const win = formatOutingWindow(item);
                return (
                  <div
                    key={item.id}
                    className={`p-4 sm:px-5 flex flex-col lg:flex-row lg:items-center justify-between gap-3 ${
                      overdue ? 'bg-red-50/50' : 'hover:bg-slate-50/70'
                    }`}
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-[#14382C]">{item.studentName}</span>
                        <span className="font-mono text-[11px] font-semibold px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                          {item.usn}
                        </span>
                        {item.passCode && (
                          <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200">
                            {item.passCode}
                          </span>
                        )}
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                            overdue
                              ? 'bg-red-100 text-red-800 border-red-200'
                              : 'bg-amber-50 text-amber-800 border-amber-200'
                          }`}
                        >
                          {overdue ? 'Overdue Return' : 'Checked Out'}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600">
                        Hostel <strong>{item.hostelBlock}</strong> (Room {item.roomNumber}) • Destination:{' '}
                        <strong>{item.destinationCity}</strong> • Checked Out: {formatDateTime(item.checkedOutAt)} • Expected Return: <strong>{win.to}</strong>
                      </p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={!canMutateGate || quickCheckingInId === item.id}
                        onClick={() => handleQuickCheckIn(item)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-emerald-700 text-white hover:bg-emerald-800 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                      >
                        <LogIn className="w-3.5 h-3.5" />
                        {quickCheckingInId === item.id ? 'Recording...' : 'Record Check-In'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : filteredRecentLogs.length === 0 ? (
          opsSearch.trim() ? (
            <div className="p-6">
              <SearchEmptyState
                query={opsSearch}
                onClear={() => setOpsSearch('')}
                contextLabel="gate scan logs"
              />
            </div>
          ) : (
          <div className="py-12 text-center space-y-1.5 px-4">
            <ClipboardList className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="text-xs font-semibold text-slate-600">No gate scan audit logs recorded yet</p>
            <p className="text-[11px] text-slate-400">
              Every Main Gate check-out and return check-in creates an immutable timestamped audit entry here.
            </p>
          </div>
          )
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-4 font-semibold">Action</th>
                  <th className="py-2.5 px-4 font-semibold">Gate Pass Code</th>
                  <th className="py-2.5 px-4 font-semibold">Student &amp; USN</th>
                  <th className="py-2.5 px-4 font-semibold">Hostel</th>
                  <th className="py-2.5 px-4 font-semibold">Guard Name</th>
                  <th className="py-2.5 px-4 font-semibold">Remarks</th>
                  <th className="py-2.5 px-4 font-semibold">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRecentLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4">
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                          log.action === 'check_out'
                            ? 'bg-amber-50 text-amber-800 border-amber-200'
                            : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        }`}
                      >
                        {log.action === 'check_out' ? 'CHECK-OUT' : 'CHECK-IN'}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 font-mono font-bold text-[#14382C]">{log.gatePassCode || '—'}</td>
                    <td className="py-2.5 px-4">
                      <span className="font-semibold text-slate-900">{log.studentName}</span>{' '}
                      <span className="font-mono text-[11px] text-slate-500">({log.usn})</span>
                    </td>
                    <td className="py-2.5 px-4 text-slate-700">{log.hostelBlock || '—'}</td>
                    <td className="py-2.5 px-4 text-slate-700 font-medium">{log.guardName}</td>
                    <td className="py-2.5 px-4 text-slate-500 max-w-xs truncate">{log.remarks || '—'}</td>
                    <td className="py-2.5 px-4 text-slate-600 whitespace-nowrap">{formatDateTime(log.scannedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
