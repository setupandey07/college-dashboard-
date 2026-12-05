import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Upload,
  UserPlus,
  XCircle
} from 'lucide-react';
import { PageHeader } from '../components/common/PageHeader';
import { PermissionGateNotice } from '../components/common/PermissionGateNotice';
import { StatusBadge } from '../components/common/StatusBadge';
import { useSessionAuth } from '../context/SessionAuthContext';
import {
  deleteStudentEnrollment,
  listScopedIdentities,
  submitEnrollment,
  withdrawStudentConsent
} from '../services/api/enrollmentService';
import {
  EnrollmentActionResponse,
  EnrollmentIdentityStatusItem
} from '../types/api';

const DEFAULT_POLICY_VERSION = 'v1.0-synthetic-pilot';

export const StudentRegistrationPage: React.FC = () => {
  const { token, hasPermission } = useSessionAuth();
  const [items, setItems] = useState<EnrollmentIdentityStatusItem[]>([]);
  const [selectedStudentId, setSelectedStudentId] = useState<string>('');
  const [consentChecked, setConsentChecked] = useState<boolean>(false);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [updateMode, setUpdateMode] = useState<'create' | 'replace' | 'append'>('create');
  const [busy, setBusy] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<EnrollmentActionResponse | null>(null);

  const loadIdentities = useCallback(async () => {
    if (!token || !hasPermission('enrollment:read')) {
      setItems([]);
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      const resp = await listScopedIdentities(token);
      setItems(resp.identities);
      if (resp.identities.length > 0 && !selectedStudentId) {
        setSelectedStudentId(resp.identities[0].identity.student_id);
      }
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load identities.');
    } finally {
      setBusy(false);
    }
  }, [token, hasPermission, selectedStudentId]);

  useEffect(() => {
    void loadIdentities();
  }, [loadIdentities]);

  const currentItem = items.find(i => i.identity.student_id === selectedStudentId) || null;
  const currentRecord = currentItem?.enrollment || null;
  const isActive = currentRecord?.enrollment_status === 'ACTIVE';

  const handleSubmit = async (evt: React.FormEvent) => {
    evt.preventDefault();
    if (!token) {
      setErrorMsg('Sign in with a signed Bearer JWT in Settings first.');
      return;
    }
    if (!selectedStudentId) {
      setErrorMsg('Select a synthetic test identity first.');
      return;
    }
    if (!consentChecked) {
      setErrorMsg('Explicit student biometric consent must be confirmed before enrollment.');
      return;
    }
    if (selectedFiles.length === 0) {
      setErrorMsg('Select one to five JPEG/PNG/WEBP sample images.');
      return;
    }

    setBusy(true);
    setErrorMsg(null);
    try {
      const effectiveMode = isActive && updateMode === 'create' ? 'replace' : updateMode;
      const result = await submitEnrollment({
        token,
        studentId: selectedStudentId,
        consentGranted: consentChecked,
        consentPolicyVersion: DEFAULT_POLICY_VERSION,
        files: selectedFiles,
        mode: effectiveMode
      });
      setLastResult(result);
      setSelectedFiles([]);
      await loadIdentities();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Enrollment request failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleWithdrawConsent = async () => {
    if (!token || !selectedStudentId) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await withdrawStudentConsent(token, selectedStudentId);
      setLastResult(res);
      setConsentChecked(false);
      await loadIdentities();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Consent withdrawal failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!token || !selectedStudentId) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await deleteStudentEnrollment(token, selectedStudentId);
      setLastResult(res);
      setConsentChecked(false);
      await loadIdentities();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Enrollment deletion failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        title="Student Registration"
        description="Consent-enforced encrypted biometric enrollment for synthetic test identities (Phase 4B)."
        actions={
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void loadIdentities()}
            disabled={busy || !token}
          >
            <RefreshCw size={15} />
            <span>Refresh Roster</span>
          </button>
        }
      />

      <PermissionGateNotice
        requiredPermission="enrollment:write"
        workflowLabel="Encrypted Biometric Enrollment"
      />

      <div className="two-col-grid">
        <section className="card" aria-label="Enrollment Form">
          <div className="card-header">
            <h3 className="card-title">
              <UserPlus size={17} />
              <span>Enroll / Update Synthetic Identity</span>
            </h3>
            <StatusBadge
              variant={isActive ? 'ok' : 'neutral'}
              label={currentRecord ? currentRecord.enrollment_status : 'NOT_ENROLLED'}
            />
          </div>

          <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem', fontSize: '0.875rem' }}>
              <span>Authorized Synthetic Identity</span>
              <select
                value={selectedStudentId}
                onChange={e => {
                  setSelectedStudentId(e.target.value);
                  setConsentChecked(false);
                }}
                style={{ padding: '0.55rem', borderRadius: '8px', border: '1px solid var(--border-strong)' }}
              >
                <option value="">-- Select Synthetic Identity --</option>
                {items.map(item => (
                  <option key={item.identity.student_id} value={item.identity.student_id}>
                    {item.identity.student_id} · {item.identity.section_id} (
                    {item.enrollment?.enrollment_status ?? 'NOT_ENROLLED'})
                  </option>
                ))}
              </select>
            </label>

            {isActive && (
              <label style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem', fontSize: '0.875rem' }}>
                <span>Update Mode</span>
                <select
                  value={updateMode === 'create' ? 'replace' : updateMode}
                  onChange={e => setUpdateMode(e.target.value as 'replace' | 'append')}
                  style={{ padding: '0.55rem', borderRadius: '8px', border: '1px solid var(--border-strong)' }}
                >
                  <option value="replace">Replace Stored Samples</option>
                  <option value="append">Append Additional Samples</option>
                </select>
              </label>
            )}

            <label
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: '0.55rem',
                padding: '0.7rem',
                borderRadius: '8px',
                background: 'var(--bg-subtle)',
                fontSize: '0.85rem'
              }}
            >
              <input
                type="checkbox"
                checked={consentChecked}
                onChange={e => setConsentChecked(e.target.checked)}
              />
              <span>
                I confirm explicit student biometric consent under policy{' '}
                <code>{DEFAULT_POLICY_VERSION}</code>. Uploading a photograph alone never implies consent.
              </span>
            </label>

            <label style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem', fontSize: '0.875rem' }}>
              <span>Face Sample Photos (1–5 clear frontal images; decoded in memory only)</span>
              <input
                type="file"
                multiple
                accept="image/jpeg,image/png,image/webp"
                capture="user"
                onChange={e => setSelectedFiles(Array.from(e.target.files || []))}
              />
            </label>

            {errorMsg && (
              <div
                role="alert"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.5rem',
                  padding: '0.65rem 0.85rem',
                  borderRadius: '8px',
                  background: 'var(--status-err-bg)',
                  border: '1px solid var(--status-err-border)',
                  color: 'var(--status-err-text)',
                  fontSize: '0.85rem'
                }}
              >
                <ShieldAlert size={16} />
                <span>{errorMsg}</span>
              </div>
            )}

            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
              <button type="submit" className="btn btn-primary" disabled={busy || !token}>
                <Upload size={15} />
                <span>{busy ? 'Processing...' : isActive ? 'Update Enrollment' : 'Enroll Identity'}</span>
              </button>

              {isActive && (
                <button
                  type="button"
                  className="btn"
                  onClick={() => void handleWithdrawConsent()}
                  disabled={busy}
                  style={{ border: '1px solid var(--status-warn-border)', background: 'var(--status-warn-bg)' }}
                >
                  <XCircle size={15} />
                  <span>Withdraw Consent</span>
                </button>
              )}

              {currentRecord && (
                <button
                  type="button"
                  className="btn"
                  onClick={() => void handleDelete()}
                  disabled={busy}
                  style={{ border: '1px solid var(--status-err-border)', background: 'var(--status-err-bg)' }}
                >
                  <Trash2 size={15} />
                  <span>Delete Template</span>
                </button>
              )}
            </div>
          </form>
        </section>

        <section className="card" aria-label="Consent and Vault Verification Status">
          <div className="card-header">
            <h3 className="card-title">
              <CheckCircle2 size={17} />
              <span>Consent &amp; Vault Record</span>
            </h3>
            <StatusBadge
              variant={currentRecord?.vault_template_present ? 'ok' : 'neutral'}
              label={currentRecord?.vault_template_present ? 'AES-GCM Encrypted' : 'No Vault Blob'}
            />
          </div>

          {currentRecord ? (
            <div className="detail-list">
              <div className="detail-row">
                <span className="detail-key">Consent Status</span>
                <span className="detail-value mono">
                  {currentRecord.consent_status} ({currentRecord.consent_policy_version})
                </span>
              </div>
              <div className="detail-row">
                <span className="detail-key">Template &amp; Key Version</span>
                <span className="detail-value mono">
                  {currentRecord.template_version} · {currentRecord.key_id}
                </span>
              </div>
              <div className="detail-row">
                <span className="detail-key">Enrollment / Deletion</span>
                <span className="detail-value mono">
                  {currentRecord.enrollment_status} · {currentRecord.deletion_status}
                </span>
              </div>
              <div className="detail-row">
                <span className="detail-key">Stored Encrypted Samples</span>
                <span className="detail-value mono">{currentRecord.sample_count}</span>
              </div>
            </div>
          ) : (
            <p style={{ margin: 0, fontSize: '0.875rem', color: 'var(--text-secondary)' }}>
              No active or historical consent record found for the selected synthetic student.
            </p>
          )}

          {lastResult && lastResult.samples.length > 0 && (
            <div style={{ marginTop: '1rem' }}>
              <h4 style={{ margin: '0 0 0.5rem', fontSize: '0.85rem' }}>Sample Quality Feedback</h4>
              <div className="detail-list">
                {lastResult.samples.map(sample => (
                  <div className="detail-row" key={sample.sample_index}>
                    <span className="detail-key">Sample #{sample.sample_index + 1}</span>
                    <span className="detail-value mono">
                      {sample.quality.category} · blur={sample.quality.blur_score} · lum=
                      {sample.quality.brightness_mean}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>
    </>
  );
};
