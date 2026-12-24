'use client';

import { useState } from 'react';
import { Plus, Pencil, Trash2, Lock } from 'lucide-react';
import { useAuth } from '@/context/auth-context';
import { useToast } from '@/context/toast-context';
import { useApiQuery } from '@/hooks/use-api-query';
import { Button, Filter, IconButton, Input, SearchField, Select, Textarea } from '@/components/ui/controls';
import { DataTable, EmptyState, ErrorState, Pagination, Skeleton, StatusBadge } from '@/components/ui/surfaces';
import { ConfirmDialog, Dialog } from '@/components/ui/dialog';
import {
  errorSummary,
  extractFieldErrors,
  formatDate,
  parsePositiveInt,
  PAYER_RULE_TYPES,
} from './helpers';
import styles from './shared.module.css';

function buildRuleJson(form) {
  if (form.ruleType === 'PRIOR_AUTH') {
    if (form.priorAuthMode === 'planNames') {
      const names = form.planNameTerms
        .split(/[\n,]/)
        .map(item => item.trim())
        .filter(Boolean);
      return { requiredForPlanNameContains: names };
    }
    return { required: Boolean(form.priorAuthRequired) };
  }
  const json = {
    synthetic: true,
    requiresAuthForPlusPlan: Boolean(form.requiresAuthForPlusPlan),
  };
  if (form.policyNote.trim()) json.note = form.policyNote.trim();
  return json;
}

function formFromRule(rule) {
  const json = rule.ruleJson && typeof rule.ruleJson === 'object' ? rule.ruleJson : {};
  const isPlanNames = Array.isArray(json.requiredForPlanNameContains);
  return {
    payerId: String(rule.payerId ?? ''),
    planId: rule.planId ? String(rule.planId) : '',
    ruleType: rule.ruleType || 'PRIOR_AUTH',
    effectiveDate: formatDate(rule.effectiveDate) === '—' ? '' : formatDate(rule.effectiveDate),
    priorAuthMode: isPlanNames ? 'planNames' : 'boolean',
    priorAuthRequired: Boolean(json.required),
    planNameTerms: isPlanNames ? json.requiredForPlanNameContains.join(', ') : '',
    requiresAuthForPlusPlan: Boolean(json.requiresAuthForPlusPlan),
    policyNote: typeof json.note === 'string' ? json.note : '',
  };
}

const DEFAULT_FORM = {
  payerId: '',
  planId: '',
  ruleType: 'PRIOR_AUTH',
  effectiveDate: new Date().toISOString().slice(0, 10),
  priorAuthMode: 'boolean',
  priorAuthRequired: true,
  planNameTerms: '',
  requiresAuthForPlusPlan: true,
  policyNote: '',
};

export function RulesTab({ payerOptions = [], planOptions = [], onChanged }) {
  const { user, api } = useAuth();
  const notify = useToast();
  const isAdmin = user?.role === 'ADMIN';
  const canRead = ['ADMIN', 'BILLING_SPECIALIST'].includes(user?.role);

  const [search, setSearch] = useState('');
  const [payerFilter, setPayerFilter] = useState('');
  const [ruleTypeFilter, setRuleTypeFilter] = useState('');
  const [page, setPage] = useState(1);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(DEFAULT_FORM);
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  const query = {
    page,
    limit: 20,
    ...(search.trim() ? { search: search.trim() } : {}),
    ...(payerFilter ? { payerId: payerFilter } : {}),
    ...(ruleTypeFilter ? { ruleType: ruleTypeFilter } : {}),
  };
  const { data, meta, error, loading, reload } = useApiQuery(canRead ? '/payers/rules' : null, query);

  if (!canRead) {
    return (
      <EmptyState
        icon={Lock}
        title="Payer rules are restricted"
        description="The backend restricts payer policy rules to Administrators and Billing specialists. Coders can view Payers, Plans, and Claim-Edit Rules."
      />
    );
  }

  const rows = Array.isArray(data) ? data : [];
  const payerName = id => {
    const match = payerOptions.find(p => Number(p.id) === Number(id));
    return match ? `${match.name} (#${id})` : `Payer #${id}`;
  };
  const planName = id => {
    if (!id) return 'All plans (payer-wide)';
    const match = planOptions.find(p => Number(p.id) === Number(id));
    return match ? `${match.name} (#${id})` : `Plan #${id}`;
  };

  const matchingPlans = form.payerId
    ? planOptions.filter(plan => String(plan.payerId) === String(form.payerId))
    : planOptions;

  function openCreate() {
    setEditing(null);
    setForm({
      ...DEFAULT_FORM,
      payerId: payerFilter || (payerOptions[0] ? String(payerOptions[0].id) : ''),
    });
    setFieldErrors({});
    setFormError('');
    setDialogOpen(true);
  }

  function openEdit(rule) {
    setEditing(rule);
    setForm(formFromRule(rule));
    setFieldErrors({});
    setFormError('');
    setDialogOpen(true);
  }

  async function handleSubmit(event) {
    event.preventDefault();
    const local = {};
    const payerId = parsePositiveInt(form.payerId);
    const planId = form.planId ? parsePositiveInt(form.planId) : null;
    if (!payerId) local.payerId = 'Select a payer.';
    if (form.planId && !planId) local.planId = 'Plan ID must be a positive integer.';
    if (!form.effectiveDate) local.effectiveDate = 'Effective date is required.';
    const ruleJson = buildRuleJson(form);
    if (form.ruleType === 'PRIOR_AUTH' && form.priorAuthMode === 'planNames' && !ruleJson.requiredForPlanNameContains.length) {
      local.planNameTerms = 'Enter at least one plan name keyword.';
    }
    if (Object.keys(local).length) {
      setFieldErrors(local);
      setFormError('Fix the highlighted fields before saving.');
      return;
    }
    setSaving(true);
    setFormError('');
    setFieldErrors({});
    const body = {
      payerId,
      planId,
      ruleType: form.ruleType,
      ruleJson,
      effectiveDate: form.effectiveDate,
    };
    try {
      if (editing) {
        await api(`/payers/rules/${editing.id}`, { method: 'PATCH', body });
        notify(`Updated payer rule #${editing.id}.`, 'success');
      } else {
        await api('/payers/rules', { method: 'POST', body });
        notify(`Created ${form.ruleType} rule.`, 'success');
      }
      setDialogOpen(false);
      reload();
      onChanged?.();
    } catch (err) {
      setFieldErrors(extractFieldErrors(err));
      setFormError(errorSummary(err, 'Could not save payer rule.'));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError('');
    try {
      await api(`/payers/rules/${deleteTarget.id}`, { method: 'DELETE' });
      notify(`Deleted payer rule #${deleteTarget.id}.`, 'success');
      setDeleteTarget(null);
      reload();
      onChanged?.();
    } catch (err) {
      setDeleteError(errorSummary(err, 'Could not delete payer rule.'));
    } finally {
      setDeleting(false);
    }
  }

  const columns = [
    { key: 'id', label: 'ID', render: row => <code>#{row.id}</code> },
    { key: 'payerId', label: 'Payer', render: row => payerName(row.payerId) },
    { key: 'planId', label: 'Scope / plan', render: row => planName(row.planId) },
    { key: 'ruleType', label: 'Rule type', render: row => <StatusBadge tone="neutral">{row.ruleType}</StatusBadge> },
    { key: 'ruleJson', label: 'Policy configuration', render: row => <code style={{ fontSize: 12 }}>{JSON.stringify(row.ruleJson)}</code> },
    { key: 'effectiveDate', label: 'Effective date', render: row => <code>{formatDate(row.effectiveDate)}</code> },
    ...(isAdmin ? [{
      key: 'actions',
      label: 'Actions',
      render: row => (
        <div className={styles.rowActions}>
          <IconButton label={`Edit rule #${row.id}`} onClick={() => openEdit(row)}><Pencil size={15} /></IconButton>
          <IconButton label={`Delete rule #${row.id}`} onClick={() => { setDeleteError(''); setDeleteTarget(row); }}><Trash2 size={15} /></IconButton>
        </div>
      ),
    }] : []),
  ];

  const previewJson = buildRuleJson(form);

  return <>
    <div className={styles.sectionHeader}>
      <div>
        <h2>Payer policy rules</h2>
        <p>Deterministic payer and plan rules evaluated during claim validation.</p>
      </div>
      {isAdmin ? (
        <Button onClick={openCreate}><Plus size={16} aria-hidden="true" /> Add rule</Button>
      ) : (
        <StatusBadge tone="neutral">Read-only</StatusBadge>
      )}
    </div>

    <div className={styles.toolbar}>
      <div className={styles.toolbarSearch}>
        <SearchField
          label="Search payer rules"
          placeholder="Search rule type…"
          value={search}
          onChange={value => { setSearch(value); setPage(1); }}
        />
      </div>
      <div className={styles.toolbarFilter}>
        <Filter
          label="Payer"
          value={payerFilter}
          onChange={value => { setPayerFilter(value); setPage(1); }}
          options={[
            { value: '', label: 'All payers' },
            ...payerOptions.map(payer => ({ value: String(payer.id), label: payer.name })),
          ]}
        />
      </div>
      <div className={styles.toolbarFilter}>
        <Filter
          label="Rule type"
          value={ruleTypeFilter}
          onChange={value => { setRuleTypeFilter(value); setPage(1); }}
          options={[{ value: '', label: 'All types' }, ...PAYER_RULE_TYPES]}
        />
      </div>
    </div>

    {loading ? (
      <Skeleton label="Loading payer rules" rows={5} />
    ) : error?.status === 403 ? (
      <ErrorState title="Access denied" message={error.message} />
    ) : error ? (
      <ErrorState title="Could not load payer rules" message={errorSummary(error)} onRetry={reload} />
    ) : !rows.length ? (
      <EmptyState
        title="No payer rules found"
        description={search || payerFilter || ruleTypeFilter
          ? 'No rules match your active filters.'
          : 'No payer policy rules have been created yet.'}
        action={isAdmin ? <Button onClick={openCreate}><Plus size={16} aria-hidden="true" /> Add rule</Button> : undefined}
      />
    ) : <>
      <DataTable caption="Payer policy rules" columns={columns} rows={rows} />
      <Pagination meta={meta} onPage={setPage} busy={loading} />
    </>}

    <Dialog open={dialogOpen} onClose={() => { if (!saving) setDialogOpen(false); }} title={editing ? `Edit payer rule #${editing.id}` : 'Add payer rule'} className={styles.wideDialog}>
      <form className={styles.dialogBody} onSubmit={handleSubmit} noValidate>
        {formError && <div className={styles.dangerBanner} role="alert">{formError}</div>}
        <div className={styles.formGrid}>
          {payerOptions.length > 0 ? (
            <Select label="Payer *" value={form.payerId} error={fieldErrors.payerId}
              onChange={e => setForm(f => ({ ...f, payerId: e.target.value, planId: '' }))}>
              <option value="">Select payer…</option>
              {payerOptions.map(payer => <option key={payer.id} value={payer.id}>{payer.name} (#{payer.id})</option>)}
            </Select>
          ) : (
            <Input label="Payer ID *" type="number" min="1" value={form.payerId} error={fieldErrors.payerId}
              onChange={e => setForm(f => ({ ...f, payerId: e.target.value }))} />
          )}
          <Select label="Plan scope (optional)" value={form.planId} error={fieldErrors.planId}
            onChange={e => setForm(f => ({ ...f, planId: e.target.value }))}>
            <option value="">All plans (payer-wide)</option>
            {matchingPlans.map(plan => <option key={plan.id} value={plan.id}>{plan.name} (#{plan.id})</option>)}
          </Select>
          <Select label="Rule type *" value={form.ruleType} error={fieldErrors.ruleType}
            onChange={e => setForm(f => ({ ...f, ruleType: e.target.value }))}>
            {PAYER_RULE_TYPES.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
          </Select>
          <Input label="Effective date *" type="date" value={form.effectiveDate} error={fieldErrors.effectiveDate}
            onChange={e => setForm(f => ({ ...f, effectiveDate: e.target.value }))} />
        </div>

        {form.ruleType === 'PRIOR_AUTH' ? (
          <div className={styles.formStack}>
            <Select label="PRIOR_AUTH condition" value={form.priorAuthMode}
              onChange={e => setForm(f => ({ ...f, priorAuthMode: e.target.value }))}>
              <option value="boolean">Static boolean requirement</option>
              <option value="planNames">Plan name contains keyword(s)</option>
            </Select>
            {form.priorAuthMode === 'boolean' ? (
              <label className={styles.checkboxRow}>
                <input type="checkbox" checked={form.priorAuthRequired}
                  onChange={e => setForm(f => ({ ...f, priorAuthRequired: e.target.checked }))} />
                <span>Prior authorization required</span>
              </label>
            ) : (
              <Textarea label="Plan name keywords *" value={form.planNameTerms} error={fieldErrors.planNameTerms}
                placeholder="e.g. Plus, Platinum, HMO" hint="Comma- or newline-separated keywords."
                onChange={e => setForm(f => ({ ...f, planNameTerms: e.target.value }))} />
            )}
          </div>
        ) : (
          <div className={styles.formStack}>
            <label className={styles.checkboxRow}>
              <input type="checkbox" checked={form.requiresAuthForPlusPlan}
                onChange={e => setForm(f => ({ ...f, requiresAuthForPlusPlan: e.target.checked }))} />
              <span>Require prior authorization for &ldquo;Plus plan&rdquo; names</span>
            </label>
            <Input label="Note (optional)" value={form.policyNote} placeholder="Synthetic test policy note"
              onChange={e => setForm(f => ({ ...f, policyNote: e.target.value }))} />
          </div>
        )}

        <div>
          <span className="muted" style={{ fontSize: 12 }}>Payload preview (<code>ruleJson</code>)</span>
          <pre className={styles.codePreview}>{JSON.stringify(previewJson, null, 2)}</pre>
        </div>

        <p className="muted">Updating or adding payer rules can invalidate prior validation snapshots for affected encounters.</p>

        <div className="dialog-actions">
          <Button variant="secondary" disabled={saving} onClick={() => setDialogOpen(false)}>Cancel</Button>
          <Button type="submit" busy={saving}>{editing ? 'Save rule' : 'Create rule'}</Button>
        </div>
      </form>
    </Dialog>

    <ConfirmDialog
      open={Boolean(deleteTarget)}
      onClose={() => { if (!deleting) setDeleteTarget(null); }}
      onConfirm={handleDelete}
      busy={deleting}
      destructive
      title={`Delete payer rule #${deleteTarget?.id}?`}
      description={deleteError || 'Deleting this rule can invalidate previously validated encounter snapshots.'}
      confirmLabel="Delete rule"
    />
  </>;
}
