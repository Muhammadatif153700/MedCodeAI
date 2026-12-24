'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Calculator,
  CheckCircle2,
  ClipboardCheck,
  FileChartColumn,
  Lock,
  Play,
  ReceiptText,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { useAuth } from '@/context/auth-context';
import { useToast } from '@/context/toast-context';
import { useApiQuery } from '@/hooks/use-api-query';
import { ContextDrawer, PageHeader } from '@/components/layout/workbench';
import { Button, Filter } from '@/components/ui/controls';
import {
  BentoGrid,
  Card,
  DataTable,
  EmptyState,
  ErrorState,
  Skeleton,
  StatCard,
  StatusBadge,
} from '@/components/ui/surfaces';
import { ConfirmDialog } from '@/components/ui/dialog';
import { EncounterSelector } from './encounter-selector';
import {
  CHECK_STATUS_TONES,
  describeMlUnavailable,
  ENCOUNTER_STATUS_TONES,
  errorSummary,
  formatDate,
  getSuggestionCode,
  getValidationOutcome,
  guidanceForCheck,
  isClaimEligible,
  markValidationStale,
  parsePositiveInt,
  saveValidationOutcome,
  shortHash,
} from '@/features/payers/helpers';
import styles from '@/features/payers/shared.module.css';

export function ValidationWorkbench() {
  const { user, api } = useAuth();
  const notify = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();

  const selectedId = parsePositiveInt(searchParams.get('encounterId'));
  const [resultFilter, setResultFilter] = useState('ALL');
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState('');
  const [ackOpen, setAckOpen] = useState(false);
  const [acknowledging, setAcknowledging] = useState(false);
  const [recordVersion, setRecordVersion] = useState(0);

  const canAcknowledge = ['ADMIN', 'BILLING_SPECIALIST'].includes(user?.role);
  const canReadRules = ['ADMIN', 'BILLING_SPECIALIST'].includes(user?.role);
  const isBilling = user?.role === 'BILLING_SPECIALIST';

  const {
    data: encounterPayload,
    error: encounterError,
    loading: encounterLoading,
    reload: reloadEncounter,
  } = useApiQuery(selectedId ? `/encounters/${selectedId}` : null);
  const encounter = encounterPayload?.encounter || null;

  const {
    data: suggestionsData,
    meta: suggestionsMeta,
    error: suggestionsError,
    loading: suggestionsLoading,
    reload: reloadSuggestions,
  } = useApiQuery(
    selectedId ? '/coding/suggestions' : null,
    selectedId ? { encounterId: selectedId, page: 1, limit: 100 } : null,
  );

  const payerId = encounter?.payerId ?? encounter?.payer?.id ?? null;
  const { data: payerRulesData, loading: rulesLoading, error: rulesError } = useApiQuery(
    payerId && canReadRules ? `/payers/rules/${payerId}` : null,
  );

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
  const mlSuggestions = outcome?.mlSuggestions || null;
  const mlDenialRisk = outcome?.mlDenialRisk || null;
  const warnings = outcome?.warnings || [];

  const suggestions = Array.isArray(suggestionsData) ? suggestionsData : [];
  const approvedCodes = suggestions.filter(item => ['ACCEPTED', 'EDITED'].includes(item.reviewStatus));
  const pendingSuggestions = suggestions.filter(
    item => item.reviewStatus === 'SUGGESTED'
      || (item.modifiers || []).some(mod => mod.reviewStatus === 'SUGGESTED'),
  );
  const rejectedCodes = suggestions.filter(item => item.reviewStatus === 'REJECTED');

  const results = validation?.results || [];
  const passedCount = results.filter(r => r.status === 'PASSED').length;
  const warningCount = results.filter(r => r.status === 'WARNING').length;
  const failedCount = results.filter(r => r.status === 'FAILED').length;
  const hasHighDeterministicRisk = denialRisks.some(r => r.riskLevel === 'HIGH');

  const filteredResults = resultFilter === 'ALL'
    ? results
    : results.filter(r => r.status === resultFilter);

  const claimGate = isClaimEligible(cachedRecord);
  const hasIncompleteEvidence = Boolean(
    outcome && (
      outcome.reviewRequired
      || validation?.mode === 'RULE_ONLY'
      || mlDenialRisk?.status === 'UNAVAILABLE'
      || mlDenialRisk?.status === 'PENDING'
    ),
  );
  const canSubmitAck = Boolean(
    canAcknowledge
    && outcome?.reviewRequired
    && !outcome?.reviewed
    && !cachedRecord?.staleReason
    && validation?.runId
    && results.length > 0
    && failedCount === 0
    && !hasHighDeterministicRisk
    && mlDenialRisk?.status !== 'PENDING',
  );

  function handleSelectEncounter(nextId) {
    setRunError('');
    setResultFilter('ALL');
    const nextUrl = nextId ? `/validation?encounterId=${nextId}` : '/validation';
    router.replace(nextUrl, { scroll: false });
  }

  async function runValidation() {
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
      notify(
        data.validation?.overallStatus === 'FAILED'
          ? `Validation completed with failures (Run #${data.validation.runId}).`
          : `Validation completed: ${data.validation?.overallStatus || 'OK'} (Run #${data.validation?.runId}).`,
        data.validation?.overallStatus === 'FAILED' ? 'danger' : 'success',
      );
    } catch (err) {
      if (err.status === 409) {
        markValidationStale(user?.id, selectedId, err.message);
        setRecordVersion(v => v + 1);
      }
      setRunError(errorSummary(err, 'Validation run failed.'));
      notify(errorSummary(err, 'Validation run failed.'), 'danger');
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
      notify(`Acknowledged ML/validation evidence for run #${validation.runId}.`, 'success');
    } catch (err) {
      if (err.status === 409) {
        markValidationStale(user?.id, selectedId, err.message);
        setRecordVersion(v => v + 1);
      }
      setAckOpen(false);
      setRunError(errorSummary(err, 'Could not acknowledge validation evidence.'));
      notify(errorSummary(err, 'Could not acknowledge validation evidence.'), 'danger');
    } finally {
      setAcknowledging(false);
    }
  }

  const codeColumns = [
    { key: 'codeType', label: 'Type', render: row => <StatusBadge tone="neutral">{row.codeType}</StatusBadge> },
    { key: 'code', label: 'Code', render: row => <code>{getSuggestionCode(row)}</code> },
    { key: 'description', label: 'Description' },
    { key: 'units', label: 'Units', render: row => <span className="numeric">{row.units ?? 1}</span> },
    {
      key: 'modifiers',
      label: 'Approved modifiers',
      render: row => {
        const mods = (row.modifiers || []).filter(m => m.reviewStatus !== 'REJECTED');
        if (!mods.length) return <span className="muted">—</span>;
        return (
          <div className={styles.chipRow}>
            {mods.map(mod => (
              <StatusBadge key={mod.modifierCode} tone={mod.reviewStatus === 'ACCEPTED' ? 'success' : 'warning'}>
                {mod.modifierCode} ({mod.reviewStatus})
              </StatusBadge>
            ))}
          </div>
        );
      },
    },
    {
      key: 'reviewStatus',
      label: 'Status',
      render: row => (
        <StatusBadge tone={row.reviewStatus === 'SUGGESTED' ? 'warning' : 'success'}>
          {row.reviewStatus}
        </StatusBadge>
      ),
    },
  ];

  const rulesList = Array.isArray(payerRulesData) ? payerRulesData : [];

  return <>
    <PageHeader
      title="Claim Validation"
      description="Run deterministic payer rules and claim edits on reviewed encounters and inspect ML compatibility evidence."
    >
      <ContextDrawer title="Payer rules & guidance" defaultOpen>
        <div className={styles.drawerCard}>
          <h3><ShieldCheck size={16} aria-hidden="true" /> Applicable payer rules</h3>
          {!encounter ? (
            <p style={{ fontSize: 13 }}>Select an encounter to inspect its payer&rsquo;s rules.</p>
          ) : !canReadRules ? (
            <p style={{ fontSize: 13, display: 'flex', gap: 6 }}>
              <Lock size={15} style={{ marginTop: 2 }} aria-hidden="true" />
              <span>Payer rules require Administrator or Billing specialist access. Deterministic validation still evaluates all rules server-side.</span>
            </p>
          ) : rulesLoading ? (
            <Skeleton label="Loading payer rules" rows={2} />
          ) : rulesError ? (
            <p style={{ fontSize: 13 }}>{rulesError.message}</p>
          ) : !rulesList.length ? (
            <p style={{ fontSize: 13 }}>No custom payer rules configured for {encounter.payer?.name}.</p>
          ) : (
            <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 8 }}>
              {rulesList.map(rule => (
                <li key={rule.id} style={{ borderTop: '1px solid #ffffff20', paddingTop: 8, fontSize: 12 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                    <strong>{rule.ruleType}</strong>
                    <span>{formatDate(rule.effectiveDate)}</span>
                  </div>
                  <div style={{ color: '#afe6dd' }}>
                    {rule.planId ? `Plan #${rule.planId}` : 'All plans'}
                  </div>
                  <code style={{ fontSize: 11 }}>{JSON.stringify(rule.ruleJson)}</code>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className={styles.drawerCard}>
          <h3><ClipboardCheck size={16} aria-hidden="true" /> Prerequisite checklist</h3>
          <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 6, fontSize: 13 }}>
            <li>{encounter ? '✓' : '○'} Encounter selected</li>
            <li>{approvedCodes.length > 0 ? '✓' : '○'} Approved codes present ({approvedCodes.length})</li>
            <li>{pendingSuggestions.length === 0 && encounter ? '✓' : '○'} No pending coding reviews ({pendingSuggestions.length} pending)</li>
            <li>{validation?.runId ? '✓' : '○'} Validation run executed {validation?.runId ? `(#${validation.runId})` : ''}</li>
            <li>{claimGate.eligible ? '✓' : '○'} Ready for billing / claim prep</li>
          </ul>
        </div>

        <div className={styles.drawerCard}>
          <h3>Workflow links</h3>
          <div style={{ display: 'grid', gap: 6, fontSize: 13 }}>
            <Link href={selectedId ? `/coding?encounterId=${selectedId}` : '/coding'}>AI Coding Analysis</Link>
            <Link href={selectedId ? `/denial-risk?encounterId=${selectedId}` : '/denial-risk'}>Denial Risk Analysis</Link>
            <Link href="/payers">Payers &amp; plans</Link>
            <Link href="/libraries">Coding libraries</Link>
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
          onReloadEncounter={() => { reloadEncounter(); reloadSuggestions(); }}
        />

        {encounter && (
          <div className={styles.handoffBar} style={{ marginTop: 18 }}>
            <Button onClick={runValidation} busy={running} disabled={encounterLoading}>
              {validation ? <RefreshCw size={16} aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}
              {validation ? 'Revalidate encounter' : 'Run claim validation'}
            </Button>
            {canSubmitAck && (
              <Button variant="secondary" onClick={() => setAckOpen(true)} busy={acknowledging}>
                <CheckCircle2 size={16} aria-hidden="true" /> Acknowledge evidence
              </Button>
            )}
            <Link className="button button-secondary" href={`/denial-risk?encounterId=${selectedId}`}>
              <Activity size={16} aria-hidden="true" /> Denial risk
            </Link>
            {isBilling && (
              <Link className="button button-secondary" href={`/reimbursement?encounterId=${selectedId}`}>
                <Calculator size={16} aria-hidden="true" /> Reimbursement
              </Link>
            )}
          </div>
        )}

        {runError && (
          <div className={styles.dangerBanner} role="alert" style={{ marginTop: 16 }}>
            <XCircle size={18} style={{ marginTop: 1 }} aria-hidden="true" />
            <div>
              <strong>Validation request failed</strong>
              <p>{runError}</p>
            </div>
          </div>
        )}
      </Card>

      {selectedId && (
        <Card className="full">
          <div className={styles.sectionHeader}>
            <div>
              <h2>Approved coding suggestions</h2>
              <p>
                {suggestionsMeta?.total ? `${suggestionsMeta.total} total suggestions found` : 'Codes submitted from AI coding review.'}
                {rejectedCodes.length > 0 ? ` · ${rejectedCodes.length} rejected (excluded from snapshot)` : ''}
              </p>
            </div>
            <Link className="button button-secondary" href={`/coding?encounterId=${selectedId}`}>
              Open coding analysis <ArrowRight size={15} aria-hidden="true" />
            </Link>
          </div>

          {pendingSuggestions.length > 0 && (
            <div className={styles.warningBanner} role="status" style={{ marginBottom: 14 }}>
              <AlertTriangle size={18} style={{ marginTop: 1 }} aria-hidden="true" />
              <div>
                <strong>Pending coding review ({pendingSuggestions.length})</strong>
                <p>
                  Unreviewed suggestions or modifiers remain on this encounter. Complete review in{' '}
                  <Link className={styles.linkInline} href={`/review?encounterId=${selectedId}`}>Code review</Link>{' '}
                  before validation can advance the encounter to <code>VALIDATED</code>.
                </p>
              </div>
            </div>
          )}

          {suggestionsLoading ? (
            <Skeleton label="Loading coding suggestions" rows={3} />
          ) : suggestionsError ? (
            <ErrorState title="Could not load coding suggestions" message={errorSummary(suggestionsError)} onRetry={reloadSuggestions} />
          ) : !approvedCodes.length && !pendingSuggestions.length ? (
            <EmptyState
              title="No approved coding suggestions"
              description="This encounter has no accepted or edited codes yet. Complete AI coding and review first."
              action={<Link className="button button-secondary" href={`/coding?encounterId=${selectedId}`}>Go to AI coding</Link>}
            />
          ) : (
            <DataTable
              caption="Coding suggestions for selected encounter"
              columns={codeColumns}
              rows={[...approvedCodes, ...pendingSuggestions]}
            />
          )}
        </Card>
      )}

      {!selectedId && (
        <Card className="full">
          <EmptyState
            icon={ShieldCheck}
            title="Select an encounter to validate"
            description="Pass ?encounterId=<id> from the AI coding module or choose an encounter above to inspect approved codes and run deterministic validation."
          />
        </Card>
      )}

      {selectedId && !validation && !running && (
        <Card className="full">
          <EmptyState
            icon={ShieldAlert}
            title="No validation run loaded in this session"
            description="The backend exposes POST /validation/process-encounter to execute validation (no read-only run-history endpoint is available). Run claim validation to inspect current checks and ML evidence."
            action={encounter ? <Button onClick={runValidation} busy={running}><Play size={16} aria-hidden="true" /> Run claim validation</Button> : undefined}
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
                  <strong>Validation evidence may be stale</strong>
                  <p>{cachedRecord.staleReason} Revalidate this encounter before preparing a claim.</p>
                </div>
              </div>
            )}
            {hasIncompleteEvidence && (
              <div className={styles.warningBanner} role="status">
                <AlertTriangle size={18} style={{ marginTop: 1 }} aria-hidden="true" />
                <div>
                  <strong>Incomplete or advisory-pending validation evidence</strong>
                  <p>
                    {validation.mode === 'RULE_ONLY' && 'Compatibility ML was unavailable (RULE_ONLY mode). '}
                    {mlDenialRisk?.status === 'UNAVAILABLE' && `${describeMlUnavailable(mlDenialRisk.reason)} `}
                    {outcome.reviewRequired && 'Human acknowledgment is required before billing.'}
                    {outcome.reviewRequired && !canAcknowledge && ' Ask an Administrator or Billing specialist to review and acknowledge this run.'}
                  </p>
                </div>
              </div>
            )}
            {claimGate.eligible && (
              <div className={styles.successBanner} role="status">
                <CheckCircle2 size={18} style={{ marginTop: 1 }} aria-hidden="true" />
                <div>
                  <strong>Encounter validated for downstream billing</strong>
                  <p>All deterministic checks passed, required review is complete, and encounter status is <code>{outcome.encounterStatus}</code>.</p>
                </div>
              </div>
            )}
            {failedCount > 0 && (
              <div className={styles.dangerBanner} role="alert">
                <XCircle size={18} style={{ marginTop: 1 }} aria-hidden="true" />
                <div>
                  <strong>Mandatory validation checks failed ({failedCount})</strong>
                  <p>Human acknowledgment cannot override mandatory failures. Resolve the failed items below and revalidate.</p>
                </div>
              </div>
            )}
          </div>

          <div className={styles.summaryStrip}>
            <StatCard label="Passed checks" value={passedCount} description={`Run #${validation.runId}`} icon={CheckCircle2} />
            <StatCard label="Warnings" value={warningCount} description="Advisory / auth checks" icon={AlertTriangle} />
            <StatCard label="Failed checks" value={failedCount} description="Blocking edits or rules" icon={XCircle} />
            <StatCard
              label="Validation mode"
              value={validation.mode === 'RULES_AND_ML' ? 'Rules + ML' : 'Rule-only'}
              description={`Overall: ${validation.overallStatus}`}
              icon={ShieldCheck}
            />
          </div>
        </div>

        <Card className="wide">
          <div className={styles.sectionHeader}>
            <div>
              <h2>Validation checks</h2>
              <p>
                Run <code>#{validation.runId}</code> · Model <code>{validation.modelVersion}</code> · Snapshot{' '}
                <code title={validation.snapshotHash}>{shortHash(validation.snapshotHash)}</code>
              </p>
            </div>
            <div className={styles.toolbarFilter}>
              <Filter
                label="Filter"
                value={resultFilter}
                onChange={setResultFilter}
                options={[
                  { value: 'ALL', label: `All (${results.length})` },
                  { value: 'FAILED', label: `Failed (${failedCount})` },
                  { value: 'WARNING', label: `Warnings (${warningCount})` },
                  { value: 'PASSED', label: `Passed (${passedCount})` },
                ]}
              />
            </div>
          </div>

          {!filteredResults.length ? (
            <EmptyState title="No checks in this filter" description="Switch the filter back to All to inspect every validation result." />
          ) : (
            <div className={styles.findingList}>
              {filteredResults.map((item, idx) => (
                <article key={item.id ?? `${item.ruleType}-${idx}`} className={`${styles.findingItem} ${styles[`finding${item.status}`] || ''}`}>
                  <div className={styles.findingTop}>
                    <div className={styles.findingBadges}>
                      <StatusBadge tone={CHECK_STATUS_TONES[item.status] || 'neutral'}>{item.status}</StatusBadge>
                      <StatusBadge tone="neutral">{item.ruleType}</StatusBadge>
                      <StatusBadge tone="neutral">{item.source || 'DETERMINISTIC'}</StatusBadge>
                    </div>
                    <code style={{ fontSize: 12 }}>{item.modelVersion}</code>
                  </div>
                  <p style={{ fontWeight: 500 }}>{item.message}</p>
                  <p className="muted" style={{ fontSize: 13 }}>
                    <strong>Guidance:</strong> {guidanceForCheck(item)}
                  </p>
                </article>
              ))}
            </div>
          )}
        </Card>

        <Card className="narrow">
          <div className={styles.sectionHeader}>
            <div>
              <h2>Run metadata &amp; ML status</h2>
              <p>Advisory ML is displayed separately from mandatory deterministic rules.</p>
            </div>
          </div>

          <dl className={styles.metaGrid}>
            <div className={styles.metaItem}>
              <dt>Overall status</dt>
              <dd><StatusBadge tone={CHECK_STATUS_TONES[validation.overallStatus] || 'neutral'}>{validation.overallStatus}</StatusBadge></dd>
            </div>
            <div className={styles.metaItem}>
              <dt>Encounter status</dt>
              <dd>
                <StatusBadge tone={ENCOUNTER_STATUS_TONES[outcome.encounterStatus] || 'neutral'}>
                  {outcome.encounterStatus}
                </StatusBadge>
                {outcome.lifecycleUpdated && <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>Updated by this run</div>}
              </dd>
            </div>
            <div className={styles.metaItem}>
              <dt>Review status</dt>
              <dd>
                <StatusBadge tone={outcome.reviewRequired ? 'warning' : 'success'}>
                  {outcome.reviewed ? 'Acknowledged' : outcome.reviewRequired ? 'Review required' : 'Not required'}
                </StatusBadge>
              </dd>
            </div>
            <div className={styles.metaItem}>
              <dt>Compatibility ML</dt>
              <dd>
                <StatusBadge tone={mlSuggestions?.status === 'AVAILABLE' ? 'success' : 'warning'}>
                  {mlSuggestions?.status === 'AVAILABLE' ? 'Model-based' : 'Unavailable (rule-only)'}
                </StatusBadge>
              </dd>
            </div>
          </dl>

          <div style={{ marginTop: 16, display: 'grid', gap: 10 }}>
            <h3>Compatibility findings</h3>
            {mlSuggestions?.status === 'AVAILABLE' ? (
              mlSuggestions.findings?.length ? (
                <div className={styles.findingList}>
                  {mlSuggestions.findings.map((finding, idx) => (
                    <article key={`${finding.issue_type}-${idx}`} className={`${styles.findingItem} ${styles[`finding${finding.severity}`] || ''}`}>
                      <div className={styles.findingTop}>
                        <StatusBadge tone={finding.severity === 'ERROR' ? 'danger' : finding.severity === 'WARNING' ? 'warning' : 'neutral'}>
                          {finding.severity}
                        </StatusBadge>
                        <code style={{ fontSize: 11 }}>{finding.issue_type}</code>
                      </div>
                      <p style={{ fontSize: 13 }}>{finding.explanation}</p>
                      <p className="muted" style={{ fontSize: 12 }}><strong>Action:</strong> {finding.recommended_action}</p>
                    </article>
                  ))}
                </div>
              ) : (
                <p className="muted" style={{ fontSize: 13 }}>
                  Model <code>{mlSuggestions.model_version}</code> returned zero compatibility findings.
                </p>
              )
            ) : (
              <div className={styles.infoBanner}>
                <p style={{ fontSize: 13 }}>
                  {describeMlUnavailable(mlSuggestions?.reason)} No ML compatibility findings were simulated.
                </p>
              </div>
            )}
          </div>

          {warnings.length > 0 && (
            <div style={{ marginTop: 16, display: 'grid', gap: 8 }}>
              <h3>Run warnings</h3>
              {warnings.map((warn, idx) => (
                <div key={`${warn.code}-${idx}`} className={styles.warningBanner}>
                  <AlertTriangle size={15} style={{ marginTop: 2 }} aria-hidden="true" />
                  <span style={{ fontSize: 12 }}><strong>{warn.code}:</strong> {warn.message}</span>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="full">
          <div className={styles.sectionHeader}>
            <div>
              <h2>Downstream workflow handoff</h2>
              <p>{claimGate.reason}</p>
            </div>
            <StatusBadge tone={claimGate.eligible ? 'success' : 'warning'}>
              {claimGate.eligible ? 'Claim prerequisites met' : 'Claim gated'}
            </StatusBadge>
          </div>
          <div className={styles.handoffBar}>
            <Link className="button button-secondary" href={`/denial-risk?encounterId=${selectedId}`}>
              <Activity size={16} aria-hidden="true" /> Inspect Denial Risk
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
                  <FileChartColumn size={16} aria-hidden="true" /> Open Reports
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
                  <FileChartColumn size={16} aria-hidden="true" /> Generate Report (Locked)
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
      title={`Acknowledge validation run #${validation?.runId}?`}
      description="This records your human review of advisory ML findings or unavailable predictions on the latest validation run. It does not override mandatory rule failures or pending coding reviews."
      confirmLabel="Acknowledge evidence"
    />
  </>;
}
