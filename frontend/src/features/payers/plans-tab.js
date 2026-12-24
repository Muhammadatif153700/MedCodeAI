'use client';

import { useState } from 'react';
import { Plus, Pencil, Trash2 } from 'lucide-react';
import { useAuth } from '@/context/auth-context';
import { useToast } from '@/context/toast-context';
import { useApiQuery } from '@/hooks/use-api-query';
import { Button, Filter, IconButton, Input, SearchField, Select } from '@/components/ui/controls';
import { DataTable, EmptyState, ErrorState, Pagination, Skeleton, StatusBadge } from '@/components/ui/surfaces';
import { ConfirmDialog, Dialog } from '@/components/ui/dialog';
import { errorSummary, extractFieldErrors, parsePositiveInt } from './helpers';
import styles from './shared.module.css';

export function PlansTab({ payerOptions = [], onChanged }) {
  const { user, api } = useAuth();
  const notify = useToast();
  const isAdmin = user?.role === 'ADMIN';

  const [search, setSearch] = useState('');
  const [payerFilter, setPayerFilter] = useState('');
  const [page, setPage] = useState(1);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [payerId, setPayerId] = useState('');
  const [name, setName] = useState('');
  const [authRequired, setAuthRequired] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  const { data, meta, error, loading, reload } = useApiQuery('/payers/plans', {
    page,
    limit: 20,
    ...(search.trim() ? { search: search.trim() } : {}),
    ...(payerFilter ? { payerId: payerFilter } : {}),
  });
  const rows = Array.isArray(data) ? data : [];

  const payerName = id => {
    const match = payerOptions.find(p => Number(p.id) === Number(id));
    return match ? `${match.name} (#${id})` : `Payer #${id}`;
  };

  function openCreate() {
    setEditing(null);
    setPayerId(payerFilter || (payerOptions[0] ? String(payerOptions[0].id) : ''));
    setName('');
    setAuthRequired(false);
    setFieldErrors({});
    setFormError('');
    setDialogOpen(true);
  }

  function openEdit(plan) {
    setEditing(plan);
    setPayerId(String(plan.payerId));
    setName(plan.name ?? '');
    setAuthRequired(Boolean(plan.authRequired));
    setFieldErrors({});
    setFormError('');
    setDialogOpen(true);
  }

  async function handleSubmit(event) {
    event.preventDefault();
    const local = {};
    if (!editing && !parsePositiveInt(payerId)) local.payerId = 'Select a payer.';
    if (!name.trim()) local.name = 'Plan name is required.';
    if (name.trim().length > 120) local.name = 'Plan name must not exceed 120 characters.';
    if (Object.keys(local).length) {
      setFieldErrors(local);
      setFormError('Fix the highlighted fields before saving.');
      return;
    }
    setSaving(true);
    setFormError('');
    setFieldErrors({});
    try {
      if (editing) {
        await api(`/payers/plans/${editing.id}`, {
          method: 'PATCH',
          body: { name: name.trim(), authRequired },
        });
        notify(`Updated plan "${name.trim()}".`, 'success');
      } else {
        await api('/payers/plans', {
          method: 'POST',
          body: { payerId: parsePositiveInt(payerId), name: name.trim(), authRequired },
        });
        notify(`Created plan "${name.trim()}".`, 'success');
      }
      setDialogOpen(false);
      reload();
      onChanged?.();
    } catch (err) {
      setFieldErrors(extractFieldErrors(err));
      setFormError(errorSummary(err, 'Could not save insurance plan.'));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError('');
    try {
      await api(`/payers/plans/${deleteTarget.id}`, { method: 'DELETE' });
      notify(`Deleted plan "${deleteTarget.name}".`, 'success');
      setDeleteTarget(null);
      reload();
      onChanged?.();
    } catch (err) {
      setDeleteError(errorSummary(err, 'Could not delete insurance plan.'));
    } finally {
      setDeleting(false);
    }
  }

  const columns = [
    { key: 'id', label: 'ID', render: row => <code>#{row.id}</code> },
    { key: 'name', label: 'Plan name' },
    { key: 'payerId', label: 'Payer', render: row => payerName(row.payerId) },
    {
      key: 'authRequired',
      label: 'Prior authorization',
      render: row => row.authRequired
        ? <StatusBadge tone="warning">Required</StatusBadge>
        : <StatusBadge tone="success">Not required</StatusBadge>,
    },
    ...(isAdmin ? [{
      key: 'actions',
      label: 'Actions',
      render: row => (
        <div className={styles.rowActions}>
          <IconButton label={`Edit ${row.name}`} onClick={() => openEdit(row)}><Pencil size={15} /></IconButton>
          <IconButton label={`Delete ${row.name}`} onClick={() => { setDeleteError(''); setDeleteTarget(row); }}><Trash2 size={15} /></IconButton>
        </div>
      ),
    }] : []),
  ];

  return <>
    <div className={styles.sectionHeader}>
      <div>
        <h2>Insurance plans</h2>
        <p>Plan names and prior-authorization defaults linked to each payer.</p>
      </div>
      {isAdmin ? (
        <Button onClick={openCreate}><Plus size={16} aria-hidden="true" /> Add plan</Button>
      ) : (
        <StatusBadge tone="neutral">Read-only</StatusBadge>
      )}
    </div>

    <div className={styles.toolbar}>
      <div className={styles.toolbarSearch}>
        <SearchField
          label="Search plans"
          placeholder="Search plan name…"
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
    </div>

    {loading ? (
      <Skeleton label="Loading insurance plans" rows={5} />
    ) : error?.status === 403 ? (
      <ErrorState title="Access denied" message={error.message} />
    ) : error ? (
      <ErrorState title="Could not load plans" message={errorSummary(error)} onRetry={reload} />
    ) : !rows.length ? (
      <EmptyState
        title="No insurance plans found"
        description={search || payerFilter ? 'No plans match the active search or filter.' : 'No insurance plans have been configured yet.'}
        action={isAdmin ? <Button onClick={openCreate}><Plus size={16} aria-hidden="true" /> Add plan</Button> : undefined}
      />
    ) : <>
      <DataTable caption="Insurance plans" columns={columns} rows={rows} />
      <Pagination meta={meta} onPage={setPage} busy={loading} />
    </>}

    <Dialog open={dialogOpen} onClose={() => { if (!saving) setDialogOpen(false); }} title={editing ? `Edit plan #${editing.id}` : 'Add insurance plan'}>
      <form className={styles.dialogBody} onSubmit={handleSubmit} noValidate>
        {formError && <div className={styles.dangerBanner} role="alert">{formError}</div>}
        {!editing && (
          payerOptions.length > 0 ? (
            <Select label="Payer *" value={payerId} error={fieldErrors.payerId} onChange={e => setPayerId(e.target.value)}>
              <option value="">Select payer…</option>
              {payerOptions.map(payer => <option key={payer.id} value={payer.id}>{payer.name} (#{payer.id})</option>)}
            </Select>
          ) : (
            <Input label="Payer ID *" type="number" min="1" value={payerId} error={fieldErrors.payerId}
              onChange={e => setPayerId(e.target.value)} />
          )
        )}
        <Input label="Plan name *" maxLength={120} value={name} error={fieldErrors.name}
          placeholder="e.g. Gold PPO" onChange={e => setName(e.target.value)} />
        <label className={styles.checkboxRow}>
          <input type="checkbox" checked={authRequired} onChange={e => setAuthRequired(e.target.checked)} />
          <span>Prior authorization required for this plan</span>
        </label>
        <div className="dialog-actions">
          <Button variant="secondary" disabled={saving} onClick={() => setDialogOpen(false)}>Cancel</Button>
          <Button type="submit" busy={saving}>{editing ? 'Save changes' : 'Create plan'}</Button>
        </div>
      </form>
    </Dialog>

    <ConfirmDialog
      open={Boolean(deleteTarget)}
      onClose={() => { if (!deleting) setDeleteTarget(null); }}
      onConfirm={handleDelete}
      busy={deleting}
      destructive
      title={`Delete plan "${deleteTarget?.name}"?`}
      description={deleteError || 'Plans referenced by encounters or payer rules cannot be deleted.'}
      confirmLabel="Delete plan"
    />
  </>;
}
