'use client';

import { useState } from 'react';
import { Plus, Pencil, Trash2, Lock } from 'lucide-react';
import { useAuth } from '@/context/auth-context';
import { useToast } from '@/context/toast-context';
import { useApiQuery } from '@/hooks/use-api-query';
import { Button, Filter, IconButton, Input, SearchField, Select } from '@/components/ui/controls';
import { DataTable, EmptyState, ErrorState, Pagination, Skeleton, StatusBadge } from '@/components/ui/surfaces';
import { ConfirmDialog, Dialog } from '@/components/ui/dialog';
import {
  errorSummary,
  extractFieldErrors,
  formatCurrency,
  formatDate,
  formatPosLabel,
  normalizeUpperCode,
  parsePositiveInt,
} from '@/features/payers/helpers';
import styles from '@/features/payers/shared.module.css';

const EMPTY_FORM = {
  payerId: '',
  code: '',
  codeType: 'CPT',
  placeOfService: '11',
  geoArea: '',
  rate: '',
  effectiveDate: new Date().toISOString().slice(0, 10),
};

export function RateReferencesPanel({ payerOptions = [], onChanged }) {
  const { user, api } = useAuth();
  const notify = useToast();
  const isAdmin = user?.role === 'ADMIN';
  const canReadRates = ['ADMIN', 'BILLING_SPECIALIST'].includes(user?.role);

  const [search, setSearch] = useState('');
  const [payerFilter, setPayerFilter] = useState('');
  const [posFilter, setPosFilter] = useState('');
  const [geoFilter, setGeoFilter] = useState('');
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
    ...(payerFilter ? { payerId: payerFilter } : {}),
    ...(posFilter.trim().length === 2 ? { placeOfService: posFilter.trim() } : {}),
    ...(geoFilter.trim() ? { geoArea: geoFilter.trim() } : {}),
  };
  const { data, meta, error, loading, reload } = useApiQuery(canReadRates ? '/payers/rates' : null, query);

  if (!canReadRates) {
    return (
      <EmptyState
        icon={Lock}
        title="Rate references are restricted"
        description="The backend restricts rate reference reads to Administrators and Billing specialists. Coders can browse ICD-10-CM, CPT, HCPCS, and Modifiers."
      />
    );
  }

  const payerName = id => {
    const match = payerOptions.find(p => Number(p.id) === Number(id));
    return match ? `${match.name} (#${id})` : `Payer #${id}`;
  };

  function openCreate() {
    setEditing(null);
    setForm({
      ...EMPTY_FORM,
      payerId: payerOptions[0] ? String(payerOptions[0].id) : '',
    });
    setFieldErrors({});
    setFormError('');
    setDialogOpen(true);
  }

  function openEdit(row) {
    setEditing(row);
    setForm({
      payerId: String(row.payerId ?? ''),
      code: row.code ?? '',
      codeType: '',
      placeOfService: row.placeOfService ?? '',
      geoArea: row.geoArea ?? '',
      rate: row.rate !== undefined && row.rate !== null ? String(row.rate) : '',
      effectiveDate: formatDate(row.effectiveDate) === '—' ? '' : formatDate(row.effectiveDate),
    });
    setFieldErrors({});
    setFormError('');
    setDialogOpen(true);
  }

  function validateForm() {
    const next = {};
    const payerId = parsePositiveInt(form.payerId);
    if (!payerId) next.payerId = 'Select a payer (positive ID).';
    if (!form.code.trim()) next.code = 'Enter an existing CPT or HCPCS code.';
    if (form.placeOfService.trim().length !== 2) next.placeOfService = 'Place of service must be exactly 2 characters (e.g. 11).';
    if (!form.geoArea.trim() || form.geoArea.trim().length > 32) next.geoArea = 'Geography is required (1–32 characters).';
    const rateTrim = form.rate.trim();
    if (!/^\d+(\.\d{1,2})?$/.test(rateTrim)) {
      next.rate = 'Enter a non-negative amount with at most 2 decimal places.';
    } else if (Number(rateTrim) > 99999999.99) {
      next.rate = 'Rate cannot exceed 99,999,999.99.';
    }
    if (!form.effectiveDate) next.effectiveDate = 'Effective date is required.';
    return next;
  }

  async function handleSubmit(event) {
    event.preventDefault();
    const localErrors = validateForm();
    if (Object.keys(localErrors).length) {
      setFieldErrors(localErrors);
      setFormError('Fix the highlighted fields before saving.');
      return;
    }
    setSaving(true);
    setFormError('');
    setFieldErrors({});
    const body = {
      payerId: parsePositiveInt(form.payerId),
      code: normalizeUpperCode(form.code),
      ...(form.codeType ? { codeType: form.codeType } : {}),
      placeOfService: form.placeOfService.trim(),
      geoArea: form.geoArea.trim(),
      rate: Number(form.rate.trim()),
      effectiveDate: form.effectiveDate,
    };
    try {
      if (editing) {
        await api(`/payers/rates/${editing.id}`, { method: 'PATCH', body });
        notify(`Updated rate reference #${editing.id}.`, 'success');
      } else {
        await api('/payers/rates', { method: 'POST', body });
        notify(`Created rate reference for ${body.code}.`, 'success');
      }
      setDialogOpen(false);
      reload();
      onChanged?.();
    } catch (err) {
      setFieldErrors(extractFieldErrors(err));
      setFormError(errorSummary(err, 'Could not save rate reference.'));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError('');
    try {
      await api(`/payers/rates/${deleteTarget.id}`, { method: 'DELETE' });
      notify(`Deleted rate reference #${deleteTarget.id}.`, 'success');
      setDeleteTarget(null);
      reload();
      onChanged?.();
    } catch (err) {
      setDeleteError(errorSummary(err, 'Could not delete rate reference.'));
    } finally {
      setDeleting(false);
    }
  }

  const columns = [
    { key: 'id', label: 'ID', render: row => <code>#{row.id}</code> },
    { key: 'payerId', label: 'Payer', render: row => payerName(row.payerId) },
    { key: 'code', label: 'Code', render: row => <code>{row.code}</code> },
    { key: 'placeOfService', label: 'POS', render: row => formatPosLabel(row.placeOfService) },
    { key: 'geoArea', label: 'Geography', render: row => <code>{row.geoArea}</code> },
    { key: 'rate', label: 'Rate (USD)', render: row => <span className="numeric">{formatCurrency(row.rate)}</span> },
    { key: 'effectiveDate', label: 'Effective date', render: row => <code>{formatDate(row.effectiveDate)}</code> },
    ...(isAdmin ? [{
      key: 'actions',
      label: 'Actions',
      render: row => (
        <div className={styles.rowActions}>
          <IconButton label={`Edit rate #${row.id}`} onClick={() => openEdit(row)}><Pencil size={15} /></IconButton>
          <IconButton label={`Delete rate #${row.id}`} onClick={() => { setDeleteError(''); setDeleteTarget(row); }}><Trash2 size={15} /></IconButton>
        </div>
      ),
    }] : []),
  ];

  const rows = Array.isArray(data) ? data : [];

  return <>
    <div className={styles.sectionHeader}>
      <div>
        <h2>Rate references</h2>
        <p>Contracted reimbursement rates per payer, CPT/HCPCS code, place of service, geography, and effective date.</p>
      </div>
      {isAdmin ? (
        <Button onClick={openCreate}><Plus size={16} aria-hidden="true" /> Add rate</Button>
      ) : (
        <StatusBadge tone="neutral">Read-only</StatusBadge>
      )}
    </div>

    <div className={styles.toolbar}>
      <div className={styles.toolbarSearch}>
        <SearchField
          label="Search rates"
          placeholder="Search code or geography…"
          value={search}
          onChange={value => { setSearch(value); setPage(1); }}
        />
      </div>
      {payerOptions.length > 0 && (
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
      )}
      <div className={styles.toolbarFilter}>
        <Input
          label="POS (2 digits)"
          value={posFilter}
          maxLength={2}
          placeholder="e.g. 11"
          onChange={e => { setPosFilter(e.target.value); setPage(1); }}
        />
      </div>
      <div className={styles.toolbarFilter}>
        <Input
          label="Geography"
          value={geoFilter}
          maxLength={32}
          placeholder="e.g. US-CA"
          onChange={e => { setGeoFilter(e.target.value); setPage(1); }}
        />
      </div>
    </div>

    {loading ? (
      <Skeleton label="Loading rate references" rows={5} />
    ) : error?.status === 403 ? (
      <ErrorState title="Access denied" message={error.message} />
    ) : error ? (
      <ErrorState title="Could not load rates" message={errorSummary(error)} onRetry={reload} />
    ) : !rows.length ? (
      <EmptyState
        title="No rate references found"
        description={search || payerFilter || posFilter || geoFilter
          ? 'No rates match the active search or filters.'
          : 'No payer rate references have been added yet.'}
        action={isAdmin ? <Button onClick={openCreate}><Plus size={16} aria-hidden="true" /> Add first rate</Button> : undefined}
      />
    ) : <>
      <DataTable caption="Rate references" columns={columns} rows={rows} />
      <Pagination meta={meta} onPage={setPage} busy={loading} />
    </>}

    <Dialog open={dialogOpen} onClose={() => { if (!saving) setDialogOpen(false); }} title={editing ? `Edit rate #${editing.id}` : 'Add rate reference'} className={styles.wideDialog}>
      <form className={styles.dialogBody} onSubmit={handleSubmit} noValidate>
        {formError && <div className={styles.dangerBanner} role="alert">{formError}</div>}
        <div className={styles.formGrid}>
          {payerOptions.length > 0 ? (
            <Select label="Payer *" value={form.payerId} error={fieldErrors.payerId}
              onChange={e => setForm(f => ({ ...f, payerId: e.target.value }))}>
              <option value="">Select payer…</option>
              {payerOptions.map(payer => <option key={payer.id} value={payer.id}>{payer.name} (#{payer.id})</option>)}
            </Select>
          ) : (
            <Input label="Payer ID *" type="number" min="1" value={form.payerId} error={fieldErrors.payerId}
              onChange={e => setForm(f => ({ ...f, payerId: e.target.value }))} />
          )}
          <Input label="Effective date *" type="date" value={form.effectiveDate} error={fieldErrors.effectiveDate}
            onChange={e => setForm(f => ({ ...f, effectiveDate: e.target.value }))} />
          <Input label="CPT or HCPCS code *" maxLength={32} value={form.code} error={fieldErrors.code}
            placeholder="e.g. 99213" onChange={e => setForm(f => ({ ...f, code: e.target.value }))} />
          <Select label="Code type" value={form.codeType} error={fieldErrors.codeType}
            onChange={e => setForm(f => ({ ...f, codeType: e.target.value }))}
            hint="Optional; backend validates against CPT or HCPCS.">
            <option value="">Auto-detect (CPT / HCPCS)</option>
            <option value="CPT">CPT</option>
            <option value="HCPCS">HCPCS</option>
          </Select>
          <Input label="Place of service *" maxLength={2} value={form.placeOfService} error={fieldErrors.placeOfService}
            placeholder="e.g. 11" onChange={e => setForm(f => ({ ...f, placeOfService: e.target.value }))} />
          <Input label="Geography area *" maxLength={32} value={form.geoArea} error={fieldErrors.geoArea}
            placeholder="e.g. NATIONAL or US-CA" onChange={e => setForm(f => ({ ...f, geoArea: e.target.value }))} />
          <div className={styles.formSpanFull}>
            <Input label="Rate amount (USD) *" inputMode="decimal" value={form.rate} error={fieldErrors.rate}
              placeholder="e.g. 125.50" hint="Non-negative decimal, max 2 decimal places (up to 99,999,999.99)."
              onChange={e => setForm(f => ({ ...f, rate: e.target.value }))} />
          </div>
        </div>
        <p className="muted">Changing rates can invalidate previously reviewed validation evidence for affected encounters.</p>
        <div className="dialog-actions">
          <Button variant="secondary" disabled={saving} onClick={() => setDialogOpen(false)}>Cancel</Button>
          <Button type="submit" busy={saving}>{editing ? 'Save changes' : 'Create rate'}</Button>
        </div>
      </form>
    </Dialog>

    <ConfirmDialog
      open={Boolean(deleteTarget)}
      onClose={() => { if (!deleting) setDeleteTarget(null); }}
      onConfirm={handleDelete}
      busy={deleting}
      destructive
      title={`Delete rate #${deleteTarget?.id}?`}
      description={deleteError || `Remove the ${deleteTarget?.code} rate (${deleteTarget?.geoArea}, POS ${deleteTarget?.placeOfService}) from the schedule?`}
      confirmLabel="Delete rate"
    />
  </>;
}
