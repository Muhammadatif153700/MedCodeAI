'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Activity,
  AlertTriangle,
  Calculator,
  CheckCircle2,
  Cpu,
  FileChartColumn,
  Lock,
  Play,
  ReceiptText,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { useAuth } from '@/context/auth-context';
import { useToast } from '@/context/toast-context';
import { useApiQuery } from '@/hooks/use-api-query';
import { ContextDrawer, PageHeader } from '@/components/layout/workbench';
import { Button } from '@/components/ui/controls';
import {
  BentoGrid,
  Card,
  EmptyState,
  EvidencePanel,
  RiskIndicator,
  StatCard,
  StatusBadge,
} from '@/components/ui/surfaces';
import { ConfirmDialog } from '@/components/ui/dialog';
import { EncounterSelector } from '@/features/validation/encounter-selector';
import {
  CHECK_STATUS_TONES,
  describeMlUnavailable,
  errorSummary,
  getValidationOutcome,
  isClaimEligible,
  markValidationStale,
  parsePositiveInt,
  RISK_LEVEL_TONES,
  saveValidationOutcome,
} from '@/features/payers/helpers';
import styles from '@/features/payers/shared.module.css';

export function DenialRiskWorkbench() {
  const { user, api } = useAuth();
  const notify = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();

  const selectedId = parsePositiveInt(searchParams.get('encounterId'));
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState('');
  const [ackOpen, setAckOpen] = useState(false);
  const [acknowledging, setAcknowledging] = useState(false);
  const [recordVersion, setRecordVersion] = useState(0);

  const canAcknowledge = ['ADMIN', 'BILLING_SPECIALIST'].includes(user?.role);
  const isBilling = user?.role === 'BILLING_SPECIALIST';

  const {
    data: encounterPayload,
    error: encounterError,
    loading: encounterLoading,
    reload: reloadEncounter,
  } = useApiQuery(selectedId ? `/encounters/${selectedId}` : null);
  const encounter = encounterPayload?.encounter || null;

  const cachedRecord = useMemo(
    () => {
      void recordVersion;
      return selectedId ? getValidationOutcome(user?.id, selectedId) : null;
    },
    [user?.id, selectedId, recordVersion],
  );
  const outcome = cachedRecord?.outcome || null;
  const validation = outcome?.validation || null;
  const denialRisks = outcome?.denialRisks || [];
  const mlDenialRisk = outcome?.mlDenialRisk || null;
  const mlSuggestions = outcome?.mlSuggestions || null;

  const failedCount = (validation?.results || []).filter(r => r.status === 'FAILED').length;
  const hasHighDetRisk = denialRisks.some(r => r.riskLevel === 'HIGH');
  const isMlAvailable = mlDenialRisk?.status === 'AVAILABLE';
  const isMlUnavailable = mlDenialRisk?.status === 'UNAVAILABLE';
  const isMlPending = mlDenialRisk?.status === 'PENDING';
  const claimGate = isClaimEligible(cachedRecord);

  const canSubmitAck = Boolean(
    canAcknowledge
    && outcome?.reviewRequired
    && !outcome?.reviewed
    && !cachedRecord?.staleReason
    && validation?.runId
    && (validation.results || []).length > 0
    && failedCount === 0
    && !hasHighDetRisk
    && !isMlPending,
  );

  function handleSelectEncounter(nextId) {
    setRunError('');
    router.replace(nextId ? `/denial-risk?encounterId=${nextId}` : '/denial-risk', { scroll: false });
  }

  async function runAssessment() {
    if (!selectedId) return;
    setRunning(true);
    setRunError('');
    try {
      const body = {
        encounterId: selectedId,
        ...(encounter?.placeOfService && String(encounter.placeOfService).length === 2
          ? { placeOfService: String(encounter.placeOfService) }
          : {}),
      };
      const { data } = await api('/validation/process-encounter', { method: 'POST', body });
      saveValidationOutcome(user?.id, selectedId, data);
      setRecordVersion(v => v + 1);
      reloadEncounter();
      notify(`Denial risk evidence updated from validation run #${data.validation?.runId}.`, 'success');
    } catch (err) {
      if (err.status === 409) {
        markValidationStale(user?.id, selectedId, err.message);
        setRecordVersion(v => v + 1);
      }
      setRunError(errorSummary(err, 'Could not run denial risk analysis.'));
      notify(errorSummary(err, 'Could not run denial risk analysis.'), 'danger');
    } finally {
      setRunning(false);
    }
  }

  async function handleAcknowledge() {
    if (!selectedId || !validation?.runId) return;
    setAcknowledging(true);
    setRunError('');
    try {
      const { data } = await api('/validation/process-encounter', {
        method: 'POST',
        body: { encounterId: selectedId, reviewRunId: validation.runId },
      });
      saveValidationOutcome(user?.id, selectedId, data);
      setRecordVersion(v => v + 1);
      setAckOpen(false);
      reloadEncounter();
      notify(`Acknowledged denial risk evidence for run #${validation.runId}.`, 'success');
    } catch (err) {
      if (err.status === 409) {
        markValidationStale(user?.id, selectedId, err.message);
        setRecordVersion(v => v + 1);
      }
      setAckOpen(false);
      setRunError(errorSummary(err, 'Could not acknowledge denial risk evidence.'));
      notify(errorSummary(err, 'Could not acknowledge denial risk evidence.'), 'danger');
    } finally {
      setAcknowledging(false);
    }
  }

  return <>
    <PageHeader
      title="Denial Risk Analysis"
      description="Inspect advisory ML denial-risk probability separately from mandatory deterministic denial risks."
    >
      <ContextDrawer title="Risk guidance" defaultOpen>
        <EvidencePanel title="Model vs. fallback transparency" source="MedCodeAI ML contract">
          <p style={{ fontSize: 13 }}>
            Trained-model probabilities are shown only when the backend returns <code>mlDenialRisk.status = &quot;AVAILABLE&quot;</code>.
            When unavailable, the UI never substitutes zero or estimated percentages.
          </p>
        </EvidencePanel>
        <div className={styles.drawerCard}>
          <h3><Lock size={16} aria-hidden="true" /> Acknowledgment rules</h3>
          <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 6, fontSize: 13 }}>
            <li>Only <strong>Administrators</strong> and <strong>Billing specialists</strong> can acknowledge advisory/unavailable ML runs.</li>
            <li>Acknowledgment records human review on the exact validation run ID.</li>
            <li>Mandatory failed checks and HIGH deterministic risks cannot be overridden.</li>
          </ul>
        </div>
        <div className={styles.drawerCard}>
          <h3>Workflow links</h3>
          <div style={{ display: 'grid', gap: 6, fontSize: 13 }}>
            <Link href={selectedId ? `/validation?encounterId=${selectedId}` : '/validation'}>Claim Validation</Link>
            {isBilling && <Link href={selectedId ? `/reimbursement?encounterId=${selectedId}` : '/reimbursement'}>Reimbursement Estimate</Link>}
            {isBilling && claimGate.eligible && <Link href={`/claims?encounterId=${selectedId}`}>Prepare Claim</Link>}
            <Link href={selectedId ? `/reports?encounterId=${selectedId}` : '/reports'}>Reports</Link>
          </div>
        </div>
      </ContextDrawer>
    </PageHeader>

    <BentoGrid>
      <Card className="full">
        <EncounterSelector
          selectedId={selectedId}
          onSelect={handleSelectEncounter}
          encounter={encounter}
          encounterLoading={encounterLoading}
          encounterError={encounterError}
          onReloadEncounter={reloadEncounter}
        />

        {encounter && (
          <div className={styles.handoffBar} style={{ marginTop: 18 }}>
            <Button onClick={runAssessment} busy={running} disabled={encounterLoading}>
              {validation ? <RefreshCw size={16} aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}
              {validation ? 'Re-run validation & risk' : 'Run validation & risk'}
            </Button>
            {canSubmitAck && (
              <Button variant="secondary" onClick={() => setAckOpen(true)} busy={acknowledging}>
                <CheckCircle2 size={16} aria-hidden="true" /> Acknowledge risk evidence
              </Button>
            )}
            <Link className="button button-secondary" href={`/validation?encounterId=${selectedId}`}>
              <ShieldCheck size={16} aria-hidden="true" /> Claim validation
            </Link>
          </div>
        )}

        {runError && (
          <div className={styles.dangerBanner} role="alert" style={{ marginTop: 16 }}>
            <XCircle size={18} style={{ marginTop: 1 }} aria-hidden="true" />
            <div>
              <strong>Risk analysis request failed</strong>
              <p>{runError}</p>
            </div>
          </div>
        )}
      </Card>

      {!selectedId && (
        <Card className="full">
          <EmptyState
            icon={Activity}
            title="Select an encounter"
            description="Choose an encounter above or open this page from Claim Validation (?encounterId=<id>) to inspect denial risk evidence."
          />
        </Card>
      )}

      {selectedId && !validation && !running && (
        <Card className="full">
          <EmptyState
            icon={Cpu}
            title="No risk assessment loaded yet"
            description="The backend returns denial risk predictions from POST /validation/process-encounter (no read-only risk-history endpoint is available). Run validation & risk to load current evidence."
            action={encounter ? <Button onClick={runAssessment}><Play size={16} aria-hidden="true" /> Run validation &amp; risk</Button> : undefined}
          />
        </Card>
      )}

      {validation && <>
        <div className="full">
          <div className={styles.bannerStack}>
            {cachedRecord?.staleReason && (
              <div className={styles.warningBanner} role="alert">
                <AlertTriangle size={18} style={{ marginTop: 1 }} aria-hidden="true" />
                <div>
                  <strong>Stale validation &amp; risk evidence</strong>
                  <p>{cachedRecord.staleReason} Re-run validation before acknowledging or billing.</p>
                </div>
              </div>
            )}
            {isMlUnavailable && (
              <div className={styles.warningBanner} role="status">
                <AlertTriangle size={18} style={{ marginTop: 1 }} aria-hidden="true" />
                <div>
                  <strong>ML denial-risk model unavailable — deterministic fallback active</strong>
                  <p>
                    {describeMlUnavailable(mlDenialRisk.reason)} Reason code: <code>{mlDenialRisk.reason}</code>.
                    No ML probability or prediction was generated or fabricated.
                  </p>
                </div>
              </div>
            )}
            {outcome.reviewRequired && !outcome.reviewed && (
              <div className={styles.infoBanner} role="status">
                <AlertTriangle size={18} style={{ marginTop: 1 }} aria-hidden="true" />
                <div>
                  <strong>Human acknowledgment required before billing</strong>
                  <p>
                    {failedCount > 0 || hasHighDetRisk
                      ? 'Mandatory rule failures or HIGH deterministic risks must be resolved first. Acknowledgment cannot override them.'
                      : canAcknowledge
                        ? 'Click "Acknowledge risk evidence" once you have reviewed all deterministic checks and advisory/unavailable ML evidence.'
                        : 'An Administrator or Billing specialist must acknowledge this run before claim preparation.'}
                  </p>
                </div>
              </div>
            )}
          </div>

          <div className={styles.summaryStrip}>
            <StatCard
              label="Evidence source"
              value={isMlAvailable ? 'Model-based' : 'Fallback only'}
              description={`Mode: ${validation.mode}`}
              icon={Cpu}
            />
            <StatCard
              label="ML denial probability"
              value={isMlAvailable ? `${(mlDenialRisk.denial_probability * 100).toFixed(1)}%` : 'Unavailable'}
              description={isMlAvailable ? `Level: ${mlDenialRisk.risk_level}` : `Reason: ${mlDenialRisk?.reason || 'PENDING'}`}
              icon={Activity}
            />
            <StatCard
              label="Deterministic risks"
              value={denialRisks.length}
              description={hasHighDetRisk ? 'Contains HIGH risk' : 'No HIGH risk'}
              icon={ShieldCheck}
            />
            <StatCard
              label="Review status"
              value={outcome.reviewed ? 'Reviewed' : outcome.reviewRequired ? 'Required' : 'Cleared'}
              description={`Run #${validation.runId}`}
              icon={CheckCircle2}
            />
          </div>
        </div>

        <Card className="wide">
          <div className={styles.sectionHeader}>
            <div>
              <h2>ML denial-risk prediction</h2>
              <p>Advisory machine-learning inference from the FastAPI service.</p>
            </div>
            <StatusBadge tone={isMlAvailable ? 'success' : 'warning'}>
              {isMlAvailable ? 'Model-based · AVAILABLE' : isMlPending ? 'PENDING' : 'Fallback · UNAVAILABLE'}
            </StatusBadge>
          </div>

          {isMlAvailable ? (
            <div className={styles.formStack}>
              <div style={{ padding: 16, background: 'var(--bg)', border: '1px solid var(--line)', borderRadius: 'var(--nested)' }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                  <div>
                    <div className="muted" style={{ fontSize: 12, marginBottom: 6 }}>Trained-model denial probability</div>
                    <RiskIndicator level={mlDenialRisk.risk_level} probability={mlDenialRisk.denial_probability} />
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div className="muted" style={{ fontSize: 12 }}>Model version</div>
                    <code>{mlDenialRisk.model_version}</code>
                  </div>
                </div>
              </div>

              <div>
                <h3 style={{ marginBottom: 8 }}>Contributing factors</h3>
                {mlDenialRisk.contributing_factors?.length ? (
                  <div className={styles.chipRow}>
                    {mlDenialRisk.contributing_factors.map(factor => (
                      <StatusBadge key={factor} tone={mlDenialRisk.risk_level === 'HIGH' ? 'danger' : mlDenialRisk.risk_level === 'MEDIUM' ? 'warning' : 'neutral'}>
                        {factor}
                      </StatusBadge>
                    ))}
                  </div>
                ) : (
                  <p className="muted">No specific contributing factors reported by the model.</p>
                )}
              </div>

              <div>
                <h3 style={{ marginBottom: 8 }}>Recommended actions</h3>
                {mlDenialRisk.recommended_actions?.length ? (
                  <ul style={{ display: 'grid', gap: 8, paddingLeft: 20, fontSize: 13 }}>
                    {mlDenialRisk.recommended_actions.map((action, idx) => (
                      <li key={`${idx}-${action}`}>{action}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="muted">No additional model-recommended actions.</p>
                )}
              </div>
            </div>
          ) : (
            <div className={styles.infoBanner}>
              <Cpu size={18} style={{ marginTop: 2 }} aria-hidden="true" />
              <div>
                <strong>{isMlPending ? 'Prediction still pending' : 'No ML prediction available'}</strong>
                <p>
                  {isMlPending
                    ? 'The ML denial-risk step did not complete for this run. Re-run validation to refresh.'
                    : describeMlUnavailable(mlDenialRisk?.reason)}
                </p>
                {mlDenialRisk?.reason && (
                  <p style={{ marginTop: 6, fontSize: 12 }}>
                    Server reason: <code>{mlDenialRisk.reason}</code> · Compatibility ML:{' '}
                    <code>{mlSuggestions?.status || 'UNKNOWN'}</code>
                  </p>
                )}
              </div>
            </div>
          )}
        </Card>

        <Card className="narrow">
          <div className={styles.sectionHeader}>
            <div>
              <h2>Deterministic risks</h2>
              <p>Rule-based findings persisted with run <code>#{validation.runId}</code>.</p>
            </div>
            <StatusBadge tone={CHECK_STATUS_TONES[validation.overallStatus] || 'neutral'}>
              {validation.overallStatus}
            </StatusBadge>
          </div>

          {!denialRisks.length ? (
            <EmptyState title="No deterministic risk rows" description="No deterministic risk records were returned for this run." />
          ) : (
            <div className={styles.findingList}>
              {denialRisks.map((risk, idx) => (
                <article key={risk.id ?? `${risk.issue}-${idx}`} className={`${styles.findingItem} ${styles[`finding${risk.riskLevel}`] || ''}`}>
                  <div className={styles.findingTop}>
                    <StatusBadge tone={RISK_LEVEL_TONES[risk.riskLevel] || 'neutral'}>{risk.riskLevel}</StatusBadge>
                    <StatusBadge tone="neutral">{risk.source || 'DETERMINISTIC'}</StatusBadge>
                  </div>
                  <p style={{ fontWeight: 500, fontSize: 13 }}>{risk.issue}</p>
                  <p className="muted" style={{ fontSize: 12 }}>
                    <strong>Action:</strong> {risk.recommendedAction}
                  </p>
                </article>
              ))}
            </div>
          )}
        </Card>

        <Card className="full">
          <div className={styles.sectionHeader}>
            <div>
              <h2>Next workflow step</h2>
              <p>{claimGate.reason}</p>
            </div>
            <StatusBadge tone={claimGate.eligible ? 'success' : 'warning'}>
              {claimGate.eligible ? 'Ready for billing' : 'Prerequisites pending'}
            </StatusBadge>
          </div>
          <div className={styles.handoffBar}>
            <Link className="button button-secondary" href={`/validation?encounterId=${selectedId}`}>
              <ShieldCheck size={16} aria-hidden="true" /> Back to Validation
            </Link>
            {isBilling && (
              <Link className="button button-secondary" href={`/reimbursement?encounterId=${selectedId}`}>
                <Calculator size={16} aria-hidden="true" /> Reimbursement Estimate
              </Link>
            )}
            {claimGate.eligible ? (
              <>
                {isBilling && (
                  <Link className="button button-primary" href={`/claims?encounterId=${selectedId}`}>
                    <ReceiptText size={16} aria-hidden="true" /> Prepare Claim
                  </Link>
                )}
                <Link className="button button-secondary" href={`/reports?encounterId=${selectedId}`}>
                  <FileChartColumn size={16} aria-hidden="true" /> Reports
                </Link>
              </>
            ) : (
              <>
                {isBilling && (
                  <Button disabled title={claimGate.reason}>
                    <ReceiptText size={16} aria-hidden="true" /> Prepare Claim (Locked)
                  </Button>
                )}
                <Button variant="secondary" disabled title={claimGate.reason}>
                  <FileChartColumn size={16} aria-hidden="true" /> Reports (Locked)
                </Button>
              </>
            )}
          </div>
        </Card>
      </>}
    </BentoGrid>

    <ConfirmDialog
      open={ackOpen}
      onClose={() => { if (!acknowledging) setAckOpen(false); }}
      onConfirm={handleAcknowledge}
      busy={acknowledging}
      title={`Acknowledge denial risk evidence for run #${validation?.runId}?`}
      description="Confirm that you have reviewed the deterministic risks and the advisory/unavailable ML denial-risk evidence. This does not override mandatory rule failures."
      confirmLabel="Confirm acknowledgment"
    />
  </>;
}
