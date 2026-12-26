'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  AlertTriangle,
  Calculator,
  CheckCircle2,
  MapPin,
  Plus,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useAuth } from '@/context/auth-context';
import { useToast } from '@/context/toast-context';
import { useApiQuery } from '@/hooks/use-api-query';
import { useWorkflowEncounter } from '@/store/hooks';
import { ContextDrawer, PageHeader } from '@/components/layout/workbench';
import { Button, IconButton, Input, Select } from '@/components/ui/controls';
import {
  BentoGrid,
  Card,
  DataTable,
  EmptyState,
  ErrorState,
  Skeleton,
  StatusBadge,
} from '@/components/ui/surfaces';
import { EncounterSelector } from '@/features/validation/encounter-selector';
import {
  errorSummary,
  formatCurrency,
  formatDate,
  getSuggestionCode,
  normalizeUpperCode,
  parsePositiveInt,
} from '@/features/payers/helpers';
import styles from '@/features/payers/shared.module.css';

function newItem(code = '', codeType = 'CPT', units = 1) {
  return {
    key: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    code,
    codeType,
    units: String(units),
  };
}

export function ReimbursementWorkbench() {
  const { user, api } = useAuth();
  const notify = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();

  const isBilling = user?.role === 'BILLING_SPECIALIST';
  const selectedId = parsePositiveInt(searchParams.get('encounterId'));
  const selectEncounter = useWorkflowEncounter(selectedId);
  const scopeKey = selectedId ? `enc-${selectedId}` : 'manual';

  const [draftsByScope, setDraftsByScope] = useState({});
  const [estimating, setEstimating] = useState(false);
  const [formError, setFormError] = useState('');
  const [estimateState, setEstimateState] = useState({ scopeKey: null, value: null });

  const { data: encounterPayload, error: encounterError, loading: encounterLoading, reload: reloadEncounter } = useApiQuery(
    isBilling && selectedId ? `/encounters/${selectedId}` : null,
  );
  const { data: suggestionsData, loading: suggestionsLoading } = useApiQuery(
    isBilling && selectedId ? '/coding/suggestions' : null,
    isBilling && selectedId ? { encounterId: selectedId, page: 1, limit: 100 } : null,
  );

  const encounter = encounterPayload?.encounter || null;

  const baseDraft = useMemo(() => {
    const sug = Array.isArray(suggestionsData) ? suggestionsData : [];
    const approvedProcedures = sug.filter(
      row => ['ACCEPTED', 'EDITED'].includes(row.reviewStatus) && row.codeType !== 'ICD10',
    );
    const defaultDate = encounter?.encounterDate && formatDate(encounter.encounterDate) !== '—'
      ? formatDate(encounter.encounterDate)
      : new Date().toISOString().slice(0, 10);
    return {
      payerId: encounter ? String(encounter.payerId ?? encounter.payer?.id ?? '') : '',
      planId: encounter?.planId ? String(encounter.planId) : '',
      placeOfService: encounter?.placeOfService ? String(encounter.placeOfService).slice(0, 2) : '11',
      serviceDate: defaultDate,
      geoArea: '',
      items: approvedProcedures.length
        ? approvedProcedures.map((row, idx) => ({
          key: `enc-${encounter?.id ?? 'x'}-${row.id ?? idx}`,
          code: getSuggestionCode(row),
          codeType: row.codeType || 'CPT',
          units: String(row.units || 1),
        }))
        : [newItem('', 'CPT', 1)],
    };
  }, [encounter, suggestionsData]);

  const draft = draftsByScope[scopeKey] || {};
  const payerId = draft.payerId ?? baseDraft.payerId;
  const planId = draft.planId ?? baseDraft.planId;
  const placeOfService = draft.placeOfService ?? baseDraft.placeOfService;
  const serviceDate = draft.serviceDate ?? baseDraft.serviceDate;
  const geoArea = draft.geoArea ?? baseDraft.geoArea;
  const items = draft.items ?? baseDraft.items;
  const estimate = estimateState.scopeKey === scopeKey ? estimateState.value : null;

  const { data: payerData } = useApiQuery(isBilling ? '/payers' : null, isBilling ? { page: 1, limit: 100 } : null);
  const { data: planData } = useApiQuery(
    isBilling && payerId ? '/payers/plans' : null,
    isBilling && payerId ? { payerId, page: 1, limit: 100 } : null,
  );

  const payers = Array.isArray(payerData) ? payerData : [];
  const plans = Array.isArray(planData) ? planData : [];

  function patchDraft(patch) {
    setDraftsByScope(current => ({
      ...current,
      [scopeKey]: { ...(current[scopeKey] || {}), ...patch },
    }));
  }

  if (!isBilling) {
    return (
      <Card>
        <ErrorState
          title="Billing specialist access required"
          message="POST /validation/reimbursement-estimate is restricted to Billing specialist accounts by the backend API."
        />
      </Card>
    );
  }

  function handleSelectEncounter(nextId) {
    setFormError('');
    selectEncounter(nextId);
    router.replace(nextId ? `/reimbursement?encounterId=${nextId}` : '/reimbursement', { scroll: false });
  }

  function updateItem(key, patch) {
    patchDraft({
      items: items.map(item => (item.key === key ? { ...item, ...patch } : item)),
    });
  }

  function addItem() {
    if (items.length >= 100) return;
    patchDraft({ items: [...items, newItem('', 'CPT', 1)] });
  }

  function removeItem(key) {
    patchDraft({
      items: items.length <= 1 ? [newItem('', 'CPT', 1)] : items.filter(item => item.key !== key),
    });
  }

  async function runEstimate(overrideGeoArea) {
    const activeGeo = overrideGeoArea !== undefined ? overrideGeoArea : geoArea;
    if (overrideGeoArea !== undefined) patchDraft({ geoArea: overrideGeoArea });

    const parsedPayerId = parsePositiveInt(payerId);
    if (!parsedPayerId) {
      setFormError('Select a payer before estimating reimbursement.');
      return;
    }
    if (placeOfService.trim().length !== 2) {
      setFormError('Place of service must be exactly 2 characters (e.g. 11).');
      return;
    }
    if (!serviceDate) {
      setFormError('Service date is required.');
      return;
    }
    const cleanItems = [];
    for (const item of items) {
      const code = normalizeUpperCode(item.code);
      if (!code) continue;
      const units = Number(item.units);
      if (!Number.isInteger(units) || units < 1 || units > 1000000) {
        setFormError(`Units for ${code} must be a positive integer between 1 and 1,000,000.`);
        return;
      }
      cleanItems.push({
        code,
        ...(item.codeType ? { codeType: item.codeType } : {}),
        units,
      });
    }
    if (!cleanItems.length) {
      setFormError('Add at least one procedure code (CPT or HCPCS) to estimate.');
      return;
    }

    setEstimating(true);
    setFormError('');
    const body = {
      payerId: parsedPayerId,
      ...(parsePositiveInt(planId) ? { planId: parsePositiveInt(planId) } : { planId: null }),
      placeOfService: placeOfService.trim(),
      serviceDate,
      ...(activeGeo.trim() ? { geoArea: activeGeo.trim() } : { geoArea: null }),
      items: cleanItems,
    };
    try {
      const { data } = await api('/validation/reimbursement-estimate', { method: 'POST', body });
      setEstimateState({ scopeKey, value: data.estimate });
      const incomplete = (data.estimate?.missingRates || []).length > 0;
      notify(
        incomplete
          ? 'Estimate calculated (incomplete — some rates missing or ambiguous).'
          : `Estimate calculated: ${formatCurrency(data.estimate?.totalAmount, data.estimate?.currency)}.`,
        incomplete ? 'warning' : 'success',
      );
    } catch (err) {
      setFormError(errorSummary(err, 'Could not calculate reimbursement estimate.'));
      notify(errorSummary(err, 'Could not calculate reimbursement estimate.'), 'danger');
    } finally {
      setEstimating(false);
    }
  }

  const missingRates = estimate?.missingRates || [];
  const warnings = estimate?.warnings || [];
  const ambiguousWarnings = warnings.filter(w => w.code === 'AMBIGUOUS_GEOGRAPHY');
  const isIncomplete = missingRates.length > 0 || warnings.some(w => w.code === 'ESTIMATE_INCOMPLETE');

  const estimateColumns = [
    { key: 'code', label: 'Code', render: row => <code>{row.code}</code> },
    { key: 'codeType', label: 'Type', render: row => row.codeType || <span className="muted">—</span> },
    { key: 'units', label: 'Units', render: row => <span className="numeric">{row.units}</span> },
    {
      key: 'matched',
      label: 'Rate status',
      render: row => row.matched
        ? <StatusBadge tone="success">Matched</StatusBadge>
        : <StatusBadge tone="warning">Missing / Unmatched</StatusBadge>,
    },
    {
      key: 'rate',
      label: 'Unit rate',
      render: row => row.matched && row.rate !== null
        ? <span className="numeric">{formatCurrency(row.rate, estimate?.currency)}</span>
        : <span className="muted">Not available</span>,
    },
    {
      key: 'lineTotal',
      label: 'Line total',
      render: row => row.matched && row.lineTotal !== null
        ? <strong className="numeric">{formatCurrency(row.lineTotal, estimate?.currency)}</strong>
        : <span className="muted">Excluded from total</span>,
    },
    { key: 'geoArea', label: 'Geography', render: row => row.geoArea ? <code>{row.geoArea}</code> : <span className="muted">—</span> },
    { key: 'effectiveDate', label: 'Effective date', render: row => row.effectiveDate ? <code>{formatDate(row.effectiveDate)}</code> : <span className="muted">—</span> },
    { key: 'rateReferenceId', label: 'Rate ref', render: row => row.rateReferenceId ? <code>#{row.rateReferenceId}</code> : <span className="muted">—</span> },
  ];

  return <>
    <PageHeader
      title="Reimbursement Estimation"
      description="Estimate payer reimbursement deterministically from contracted rate references, place of service, and geography."
    >
      <ContextDrawer title="Estimation notes" defaultOpen={false}>
        <div className={styles.drawerCard}>
          <h3><Calculator size={16} aria-hidden="true" /> Rate matching</h3>
          <p style={{ fontSize: 13 }}>
            Rates match the payer, code, 2-digit place of service, geography (when provided), and latest effective date on or before the service date.
          </p>
        </div>
        <div className={styles.drawerCard}>
          <h3><MapPin size={16} aria-hidden="true" /> Ambiguous geography</h3>
          <p style={{ fontSize: 13 }}>
            When multiple geographies exist for the same code and no geography is specified, the API refuses to guess. Pick one of the suggested geographies and re-run.
          </p>
        </div>
        <div className={styles.drawerCard}>
          <h3>Workflow links</h3>
          <div style={{ display: 'grid', gap: 6, fontSize: 13 }}>
            <Link href={selectedId ? `/validation?encounterId=${selectedId}` : '/validation'}>Claim Validation</Link>
            <Link href={selectedId ? `/denial-risk?encounterId=${selectedId}` : '/denial-risk'}>Denial Risk</Link>
            <Link href="/payers">Payers &amp; rate schedules</Link>
          </div>
        </div>
      </ContextDrawer>
    </PageHeader>

    <BentoGrid>
      <Card className="full">
        <EncounterSelector
          title="Load from encounter (optional)"
          selectedId={selectedId}
          onSelect={handleSelectEncounter}
          encounter={encounter}
          encounterLoading={encounterLoading}
          encounterError={encounterError}
          onReloadEncounter={() => reloadEncounter()}
        />
        {selectedId && suggestionsLoading && <Skeleton label="Loading approved procedure codes" rows={1} />}
      </Card>

      <Card className="full">
        <div className={styles.sectionHeader}>
          <div>
            <h2>Estimation parameters</h2>
            <p>Adjust payer, geography, service date, or procedure line items before calculating.</p>
          </div>
        </div>

        <form className={styles.formStack} onSubmit={e => { e.preventDefault(); runEstimate(); }} noValidate>
          {formError && <div className={styles.dangerBanner} role="alert">{formError}</div>}

          <div className={styles.formGrid}>
            <Select label="Payer *" value={payerId} onChange={e => patchDraft({ payerId: e.target.value, planId: '' })}>
              <option value="">Select payer…</option>
              {payers.map(payer => <option key={payer.id} value={payer.id}>{payer.name} (#{payer.id})</option>)}
            </Select>
            <Select label="Plan (optional)" value={planId} onChange={e => patchDraft({ planId: e.target.value })}>
              <option value="">No specific plan</option>
              {plans.map(plan => <option key={plan.id} value={plan.id}>{plan.name} (#{plan.id})</option>)}
            </Select>
            <Input label="Place of service (2 digits) *" maxLength={2} value={placeOfService}
              placeholder="e.g. 11" onChange={e => patchDraft({ placeOfService: e.target.value })} />
            <Input label="Service date *" type="date" value={serviceDate}
              onChange={e => patchDraft({ serviceDate: e.target.value })} />
            <div className={styles.formSpanFull}>
              <Input label="Geography area (optional)" maxLength={32} value={geoArea}
                placeholder="e.g. NATIONAL or US-CA" hint="Required when multiple geographic rates match a code."
                onChange={e => patchDraft({ geoArea: e.target.value })} />
            </div>
          </div>

          <div style={{ display: 'grid', gap: 10 }}>
            <div className={styles.sectionHeader} style={{ marginBottom: 4 }}>
              <h3>Line items ({items.length}/100)</h3>
              <Button variant="secondary" onClick={addItem} disabled={items.length >= 100}>
                <Plus size={15} aria-hidden="true" /> Add item
              </Button>
            </div>
            {items.map((item, idx) => (
              <div key={item.key} className={styles.inlineItemRow}>
                <Input
                  label={`Code #${idx + 1} *`}
                  maxLength={32}
                  placeholder="e.g. 99213"
                  value={item.code}
                  onChange={e => updateItem(item.key, { code: e.target.value })}
                />
                <Select
                  label="Code type"
                  value={item.codeType}
                  onChange={e => updateItem(item.key, { codeType: e.target.value })}
                >
                  <option value="CPT">CPT</option>
                  <option value="HCPCS">HCPCS</option>
                  <option value="ICD10">ICD10</option>
                </Select>
                <Input
                  label="Units *"
                  type="number"
                  min="1"
                  max="1000000"
                  value={item.units}
                  onChange={e => updateItem(item.key, { units: e.target.value })}
                />
                <IconButton label={`Remove item #${idx + 1}`} onClick={() => removeItem(item.key)}>
                  <Trash2 size={16} />
                </IconButton>
              </div>
            ))}
          </div>

          <div className={styles.handoffBar}>
            <Button type="submit" busy={estimating}>
              <Calculator size={16} aria-hidden="true" /> Calculate estimate
            </Button>
            {selectedId && isBilling && <Link className="button button-secondary" href={`/claims?encounterId=${selectedId}`}>Open claims</Link>}
            {selectedId && (
              <Link className="button button-secondary" href={`/validation?encounterId=${selectedId}`}>
                <ShieldCheck size={16} aria-hidden="true" /> Open Claim Validation
              </Link>
            )}
          </div>
        </form>
      </Card>

      {estimate && (
        <Card className="full">
          <div className={styles.sectionHeader}>
            <div>
              <h2>Estimate results</h2>
              <p>
                Payer <code>#{estimate.payerId}</code> · POS <code>{estimate.placeOfService}</code> · Service date{' '}
                <code>{formatDate(estimate.serviceDate)}</code> · Geo <code>{estimate.geoArea || 'Unspecified'}</code>
              </p>
            </div>
            <StatusBadge tone={isIncomplete ? 'warning' : estimate.found ? 'success' : 'danger'}>
              {isIncomplete ? 'Incomplete estimate' : estimate.found ? 'Complete estimate' : 'No rates matched'}
            </StatusBadge>
          </div>

          <div className={styles.bannerStack}>
            {isIncomplete && (
              <div className={styles.warningBanner} role="status">
                <AlertTriangle size={18} style={{ marginTop: 1 }} aria-hidden="true" />
                <div>
                  <strong>Incomplete estimate — missing rates excluded from total</strong>
                  <p>
                    The total below only sums matched line items. Unpriced or ambiguous codes:{' '}
                    <code>{missingRates.join(', ')}</code>.
                  </p>
                </div>
              </div>
            )}

            {ambiguousWarnings.map((warn, idx) => (
              <div key={`${warn.itemCode}-${idx}`} className={styles.warningBanner} role="status">
                <MapPin size={18} style={{ marginTop: 1 }} aria-hidden="true" />
                <div style={{ display: 'grid', gap: 8 }}>
                  <p><strong>Ambiguous geography for <code>{warn.itemCode}</code>:</strong> {warn.message}</p>
                  {Array.isArray(warn.availableGeoAreas) && warn.availableGeoAreas.length > 0 && (
                    <div className={styles.chipRow}>
                      {warn.availableGeoAreas.map(area => (
                        <Button key={area} variant="secondary" busy={estimating} onClick={() => runEstimate(area)}>
                          Use {area}
                        </Button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ))}

            {!isIncomplete && estimate.found && (
              <div className={styles.successBanner} role="status">
                <CheckCircle2 size={18} style={{ marginTop: 1 }} aria-hidden="true" />
                <span>All submitted line items matched effective contracted rates.</span>
              </div>
            )}
          </div>

          <div className={styles.totalBox} style={{ marginBottom: 16 }}>
            <div>
              <div className="muted" style={{ fontSize: 13 }}>
                {isIncomplete ? 'Partial estimated total (matched lines only)' : 'Estimated total reimbursement'}
              </div>
              <div className={styles.totalAmount}>
                {formatCurrency(estimate.totalAmount, estimate.currency)}{' '}
                <span style={{ fontSize: 14, fontWeight: 500 }}>{estimate.currency}</span>
              </div>
            </div>
            <div className={styles.chipRow}>
              <StatusBadge tone="neutral">{estimate.items?.length || 0} line items</StatusBadge>
              {missingRates.length > 0 && (
                <StatusBadge tone="warning">{missingRates.length} unpriced</StatusBadge>
              )}
            </div>
          </div>

          {estimate.items?.length ? (
            <DataTable
              caption="Itemized reimbursement estimate"
              columns={estimateColumns}
              rows={estimate.items.map((row, idx) => ({ ...row, _rowKey: `${row.code}-${row.codeType || 'NA'}-${idx}` }))}
              rowKey={row => row._rowKey}
            />
          ) : (
            <EmptyState title="No items returned" description="Add at least one procedure code and run estimation." />
          )}

          {warnings.filter(w => w.code !== 'AMBIGUOUS_GEOGRAPHY' && w.code !== 'ESTIMATE_INCOMPLETE').length > 0 && (
            <div style={{ marginTop: 16, display: 'grid', gap: 8 }}>
              <h3>Warnings</h3>
              {warnings
                .filter(w => w.code !== 'AMBIGUOUS_GEOGRAPHY' && w.code !== 'ESTIMATE_INCOMPLETE')
                .map((warn, idx) => (
                  <div key={`${warn.code}-${idx}`} className={styles.warningBanner}>
                    <AlertTriangle size={15} style={{ marginTop: 2 }} aria-hidden="true" />
                    <span style={{ fontSize: 13 }}><strong>{warn.code}:</strong> {warn.message}</span>
                  </div>
                ))}
            </div>
          )}
        </Card>
      )}
    </BentoGrid>
  </>;
}
