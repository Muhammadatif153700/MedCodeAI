'use client';

import { useState } from 'react';
import { Plus, Pencil, Trash2 } from 'lucide-react';
import { useAuth } from '@/context/auth-context';
import { useToast } from '@/context/toast-context';
import { useApiQuery } from '@/hooks/use-api-query';
import { Button, Filter, IconButton, Input, SearchField, Select } from '@/components/ui/controls';
import { DataTable, EmptyState, ErrorState, Pagination, Skeleton, StatusBadge } from '@/components/ui/surfaces';
import { ConfirmDialog, Dialog } from '@/components/ui/dialog';
import {
  CLAIM_EDIT_ACTIONS,
  errorSummary,
  extractFieldErrors,
  formatDate,
  normalizeUpperCode,
} from './helpers';
import styles from './shared.module.css';

const EMPTY_FORM = {
  ruleType: 'NCCI_EDIT',
  codeA: '',
  codeB: '',
  action: 'WARN',
  modifierCode: '',
  effectiveDate: '',
  endDate: '',
};

const ACTION_TONES = {
  WARN: 'warning',
  WARNING: 'warning',
  FLAG: 'warning',
  DENY: 'danger',
  ERROR: 'danger',
  REQUIRE_MODIFIER: 'neutral',
};

export function ClaimEditsTab({ onChanged }) {
  const { user, api } = useAuth();
  const notify = useToast();
  const isAdmin = user?.role === 'ADMIN';

  const [search, setSearch] = useState('');
  const [codeAFilter, setCodeAFilter] = useState('');
  const [codeBFilter, setCodeBFilter] = useState('');
  const [actionFilter, setActionFilter] = useState('');
  const [page, setPage] = useState(1);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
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
    ...(codeAFilter.trim() ? { codeA: normalizeUpperCode(codeAFilter) } : {}),
    ...(codeBFilter.trim() ? { codeB: normalizeUpperCode(codeBFilter) } : {}),
    ...(actionFilter ? { action: actionFilter } : {}),
  };
  const { data, meta, error, loading, reload } = useApiQuery('/payers/claim-edits', query);
  const rows = Array.isArray(data) ? data : [];

  function openCreate() {
    setEditing(null);
    setForm(EMPTY_FORM);
    setFieldErrors({});
    setFormError('');
    setDialogOpen(true);
  }

  function openEdit(row) {
    setEditing(row);
    setForm({
      ruleType: row.ruleType ?? '',
      codeA: row.codeA ?? '',
      codeB: row.codeB ?? '',
      action: row.action ?? 'WARN',
      modifierCode: row.modifierCode ?? '',
      effectiveDate: formatDate(row.effectiveDate) === '—' ? '' : formatDate(row.effectiveDate),
      endDate: formatDate(row.endDate) === '—' ? '' : formatDate(row.endDate),
    });
    setFieldErrors({});
    setFormError('');
    setDialogOpen(true);
  }

  async function handleSubmit(event) {
    event.preventDefault();
    const local = {};
    const requiresCodeB = form.action !== 'REQUIRE_MODIFIER';
    if (!form.ruleType.trim()) local.ruleType = 'Rule type is required.';
    if (!form.codeA.trim()) local.codeA = 'Primary CPT/HCPCS code (codeA) is required.';
    if (requiresCodeB && !form.codeB.trim()) {
      local.codeB = `codeB is required for ${form.action} rules.`;
    }
    if (form.effectiveDate && form.endDate && form.endDate < form.effectiveDate) {
      local.endDate = 'End date must be on or after effective date.';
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
      ruleType: form.ruleType.trim(),
      codeA: normalizeUpperCode(form.codeA),
      ...(form.codeB.trim() ? { codeB: normalizeUpperCode(form.codeB) } : (editing ? { codeB: '' } : {})),
      action: form.action,
      modifierCode: form.action === 'REQUIRE_MODIFIER' && form.modifierCode.trim()
        ? normalizeUpperCode(form.modifierCode)
        : null,
      effectiveDate: form.effectiveDate ? form.effectiveDate : null,
      endDate: form.endDate ? form.endDate : null,
    };

    try {
      if (editing) {
        await api(`/payers/claim-edits/${editing.id}`, { method: 'PATCH', body });
        notify(`Updated claim-edit rule #${editing.id}.`, 'success');
      } else {
        await api('/payers/claim-edits', { method: 'POST', body });
        notify(`Created claim-edit rule for ${body.codeA}.`, 'success');
      }
      setDialogOpen(false);
      reload();
      onChanged?.();
    } catch (err) {
      setFieldErrors(extractFieldErrors(err));
      setFormError(errorSummary(err, 'Could not save claim-edit rule.'));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError('');
    try {
      await api(`/payers/claim-edits/${deleteTarget.id}`, { method: 'DELETE' });
      notify(`Deleted claim-edit rule #${deleteTarget.id}.`, 'success');
      setDeleteTarget(null);
      reload();
      onChanged?.();
    } catch (err) {
      setDeleteError(errorSummary(err, 'Could not delete claim-edit rule.'));
    } finally {
      setDeleting(false);
    }
  }

  const columns = [
    { key: 'id', label: 'ID', render: row => <code>#{row.id}</code> },
    { key: 'ruleType', label: 'Rule type' },
    {
      key: 'codes',
      label: 'Code pair',
      render: row => <code>{row.codeA}{row.codeB ? ` / ${row.codeB}` : ''}</code>,
    },
    {
      key: 'action',
      label: 'Action',
      render: row => <StatusBadge tone={ACTION_TONES[row.action] || 'neutral'}>{row.action}</StatusBadge>,
    },
    { key: 'modifierCode', label: 'Modifier', render: row => row.modifierCode ? <code>{row.modifierCode}</code> : <span className="muted">—</span> },
    {
      key: 'window',
      label: 'Effective window',
      render: row => (
        <code>
          {row.effectiveDate ? formatDate(row.effectiveDate) : 'Any'} → {row.endDate ? formatDate(row.endDate) : 'Open'}
        </code>
      ),
    },
    ...(isAdmin ? [{
      key: 'actions',
      label: 'Actions',
      render: row => (
        <div className={styles.rowActions}>
          <IconButton label={`Edit claim-edit #${row.id}`} onClick={() => openEdit(row)}><Pencil size={15} /></IconButton>
          <IconButton label={`Delete claim-edit #${row.id}`} onClick={() => { setDeleteError(''); setDeleteTarget(row); }}><Trash2 size={15} /></IconButton>
        </div>
      ),
    }] : []),
  ];

  return <>
    <div className={styles.sectionHeader}>
      <div>
        <h2>Claim-edit rules</h2>
        <p>CPT/HCPCS compatibility edits, warnings, denials, and required-modifier rules.</p>
      </div>
      {isAdmin ? (
        <Button onClick={openCreate}><Plus size={16} aria-hidden="true" /> Add claim edit</Button>
      ) : (
        <StatusBadge tone="neutral">Read-only</StatusBadge>
      )}
    </div>

    <div className={styles.toolbar}>
      <div className={styles.toolbarSearch}>
        <SearchField
          label="Search claim-edit rules"
          placeholder="Search rule type, code, or action…"
          value={search}
          onChange={value => { setSearch(value); setPage(1); }}
        />
      </div>
      <div className={styles.toolbarFilter}>
        <Input label="Code A" maxLength={32} value={codeAFilter} placeholder="e.g. 99213"
          onChange={e => { setCodeAFilter(e.target.value); setPage(1); }} />
      </div>
      <div className={styles.toolbarFilter}>
        <Input label="Code B" maxLength={32} value={codeBFilter} placeholder="e.g. 93000"
          onChange={e => { setCodeBFilter(e.target.value); setPage(1); }} />
      </div>
      <div className={styles.toolbarFilter}>
        <Filter
          label="Action"
          value={actionFilter}
          onChange={value => { setActionFilter(value); setPage(1); }}
          options={[{ value: '', label: 'All actions' }, ...CLAIM_EDIT_ACTIONS]}
        />
      </div>
    </div>

    {loading ? (
      <Skeleton label="Loading claim-edit rules" rows={5} />
    ) : error?.status === 403 ? (
      <ErrorState title="Access denied" message={error.message} />
    ) : error ? (
      <ErrorState title="Could not load claim-edit rules" message={errorSummary(error)} onRetry={reload} />
    ) : !rows.length ? (
      <EmptyState
        title="No claim-edit rules found"
        description={search || codeAFilter || codeBFilter || actionFilter
          ? 'No claim-edit rules match the active filters.'
          : 'No claim-edit rules have been defined yet.'}
        action={isAdmin ? <Button onClick={openCreate}><Plus size={16} aria-hidden="true" /> Add claim edit</Button> : undefined}
      />
    ) : <>
      <DataTable caption="Claim-edit rules" columns={columns} rows={rows} />
      <Pagination meta={meta} onPage={setPage} busy={loading} />
    </>}

    <Dialog open={dialogOpen} onClose={() => { if (!saving) setDialogOpen(false); }} title={editing ? `Edit claim-edit rule #${editing.id}` : 'Add claim-edit rule'} className={styles.wideDialog}>
      <form className={styles.dialogBody} onSubmit={handleSubmit} noValidate>
        {formError && <div className={styles.dangerBanner} role="alert">{formError}</div>}
        <div className={styles.formGrid}>
          <Input label="Rule type *" maxLength={64} value={form.ruleType} error={fieldErrors.ruleType}
            placeholder="e.g. NCCI_EDIT" onChange={e => setForm(f => ({ ...f, ruleType: e.target.value }))} />
          <Select label="Action *" value={form.action} error={fieldErrors.action}
            onChange={e => setForm(f => ({
              ...f,
              action: e.target.value,
              ...(e.target.value !== 'REQUIRE_MODIFIER' ? { modifierCode: '' } : {}),
            }))}>
            {CLAIM_EDIT_ACTIONS.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
          </Select>
          <Input label="Code A (CPT/HCPCS) *" maxLength={32} value={form.codeA} error={fieldErrors.codeA}
            placeholder="e.g. 99213" onChange={e => setForm(f => ({ ...f, codeA: e.target.value }))} />
          <Input
            label={form.action === 'REQUIRE_MODIFIER' ? 'Code B (optional CPT/HCPCS)' : 'Code B (CPT/HCPCS) *'}
            maxLength={32}
            value={form.codeB}
            error={fieldErrors.codeB}
            placeholder="e.g. 93000"
            onChange={e => setForm(f => ({ ...f, codeB: e.target.value }))}
          />
          {form.action === 'REQUIRE_MODIFIER' && (
            <div className={styles.formSpanFull}>
              <Input label="Required modifier code (optional)" maxLength={32} value={form.modifierCode}
                error={fieldErrors.modifierCode} placeholder="e.g. 25 (leave blank to require any approved modifier)"
                onChange={e => setForm(f => ({ ...f, modifierCode: e.target.value }))} />
            </div>
          )}
          <Input label="Effective date" type="date" value={form.effectiveDate} error={fieldErrors.effectiveDate}
            onChange={e => setForm(f => ({ ...f, effectiveDate: e.target.value }))} />
          <Input label="End date" type="date" value={form.endDate} error={fieldErrors.endDate}
            onChange={e => setForm(f => ({ ...f, endDate: e.target.value }))} />
        </div>
        <p className="muted">Changes to claim-edit rules can invalidate previously validated encounter snapshots.</p>
        <div className="dialog-actions">
          <Button variant="secondary" disabled={saving} onClick={() => setDialogOpen(false)}>Cancel</Button>
          <Button type="submit" busy={saving}>{editing ? 'Save changes' : 'Create rule'}</Button>
        </div>
      </form>
    </Dialog>

    <ConfirmDialog
      open={Boolean(deleteTarget)}
      onClose={() => { if (!deleting) setDeleteTarget(null); }}
      onConfirm={handleDelete}
      busy={deleting}
      destructive
      title={`Delete claim-edit rule #${deleteTarget?.id}?`}
      description={deleteError || `Delete rule ${deleteTarget?.codeA}${deleteTarget?.codeB ? ` / ${deleteTarget.codeB}` : ''} (${deleteTarget?.action})?`}
      confirmLabel="Delete rule"
    />
  </>;
}
