'use client';

import { useState } from 'react';
import { Plus, Pencil, Trash2, ShieldCheck } from 'lucide-react';
import { useAuth } from '@/context/auth-context';
import { useToast } from '@/context/toast-context';
import { useApiQuery } from '@/hooks/use-api-query';
import { Button, IconButton, Input, SearchField } from '@/components/ui/controls';
import { DataTable, EmptyState, ErrorState, Pagination, Skeleton, StatusBadge } from '@/components/ui/surfaces';
import { ConfirmDialog, Dialog } from '@/components/ui/dialog';
import { errorSummary, extractFieldErrors } from './helpers';
import styles from './shared.module.css';

export function PayersTab({ selectedPayer, onSelectPayer, onPayersChanged }) {
  const { user, api } = useAuth();
  const notify = useToast();
  const isAdmin = user?.role === 'ADMIN';

  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [name, setName] = useState('');
  const [contact, setContact] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  const { data, meta, error, loading, reload } = useApiQuery('/payers', {
    page,
    limit: 20,
    ...(search.trim() ? { search: search.trim() } : {}),
  });
  const rows = Array.isArray(data) ? data : [];

  function openCreate() {
    setEditing(null);
    setName('');
    setContact('');
    setFieldErrors({});
    setFormError('');
    setDialogOpen(true);
  }

  function openEdit(payer) {
    setEditing(payer);
    setName(payer.name ?? '');
    setContact(payer.contact ?? '');
    setFieldErrors({});
    setFormError('');
    setDialogOpen(true);
  }

  async function handleSubmit(event) {
    event.preventDefault();
    const local = {};
    if (!name.trim()) local.name = 'Payer name is required.';
    if (name.trim().length > 120) local.name = 'Payer name must not exceed 120 characters.';
    if (contact.trim().length > 200) local.contact = 'Contact must not exceed 200 characters.';
    if (Object.keys(local).length) {
      setFieldErrors(local);
      setFormError('Fix the highlighted fields before saving.');
      return;
    }
    setSaving(true);
    setFormError('');
    setFieldErrors({});
    const body = {
      name: name.trim(),
      contact: contact.trim() ? contact.trim() : null,
    };
    try {
      if (editing) {
        const res = await api(`/payers/${editing.id}`, { method: 'PATCH', body });
        notify(`Updated payer "${res.data.name}".`, 'success');
        if (selectedPayer?.id === editing.id) onSelectPayer(res.data);
      } else {
        const res = await api('/payers', { method: 'POST', body });
        notify(`Created payer "${res.data.name}".`, 'success');
        onSelectPayer(res.data);
      }
      setDialogOpen(false);
      reload();
      onPayersChanged?.();
    } catch (err) {
      setFieldErrors(extractFieldErrors(err));
      setFormError(errorSummary(err, 'Could not save payer.'));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError('');
    try {
      await api(`/payers/${deleteTarget.id}`, { method: 'DELETE' });
      notify(`Deleted payer "${deleteTarget.name}".`, 'success');
      if (selectedPayer?.id === deleteTarget.id) onSelectPayer(null);
      setDeleteTarget(null);
      reload();
      onPayersChanged?.();
    } catch (err) {
      setDeleteError(errorSummary(err, 'Could not delete payer.'));
    } finally {
      setDeleting(false);
    }
  }

  const columns = [
    { key: 'id', label: 'ID', render: row => <code>#{row.id}</code> },
    {
      key: 'name',
      label: 'Payer name',
      render: row => (
        <button
          type="button"
          className={styles.linkInline}
          onClick={() => onSelectPayer(row)}
        >
          {row.name}
        </button>
      ),
    },
    { key: 'contact', label: 'Contact', render: row => row.contact || <span className="muted">—</span> },
    {
      key: 'policies',
      label: 'Policies',
      render: row => (
        <Button
          variant={selectedPayer?.id === row.id ? 'primary' : 'secondary'}
          onClick={() => onSelectPayer(row)}
        >
          <ShieldCheck size={14} aria-hidden="true" />
          {selectedPayer?.id === row.id ? 'Inspecting' : 'Policies'}
        </Button>
      ),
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
        <h2>Payers</h2>
        <p>Select any payer to inspect its plans and policy rules in the context drawer.</p>
      </div>
      {isAdmin ? (
        <Button onClick={openCreate}><Plus size={16} aria-hidden="true" /> Add payer</Button>
      ) : (
        <StatusBadge tone="neutral">Read-only</StatusBadge>
      )}
    </div>

    <div className={styles.toolbar}>
      <div className={styles.toolbarSearch}>
        <SearchField
          label="Search payers"
          placeholder="Search payer name or contact…"
          value={search}
          onChange={value => { setSearch(value); setPage(1); }}
        />
      </div>
    </div>

    {loading ? (
      <Skeleton label="Loading payers" rows={5} />
    ) : error?.status === 403 ? (
      <ErrorState title="Access denied" message={error.message} />
    ) : error ? (
      <ErrorState title="Could not load payers" message={errorSummary(error)} onRetry={reload} />
    ) : !rows.length ? (
      <EmptyState
        title="No payers found"
        description={search ? 'No payers match your search query.' : 'Add a synthetic payer to begin configuring plans and rules.'}
        action={isAdmin ? <Button onClick={openCreate}><Plus size={16} aria-hidden="true" /> Add payer</Button> : undefined}
      />
    ) : <>
      <DataTable caption="Insurance payers" columns={columns} rows={rows} />
      <Pagination meta={meta} onPage={setPage} busy={loading} />
    </>}

    <Dialog open={dialogOpen} onClose={() => { if (!saving) setDialogOpen(false); }} title={editing ? `Edit payer #${editing.id}` : 'Add payer'}>
      <form className={styles.dialogBody} onSubmit={handleSubmit} noValidate>
        {formError && <div className={styles.dangerBanner} role="alert">{formError}</div>}
        <Input label="Payer name *" maxLength={120} value={name} error={fieldErrors.name}
          placeholder="e.g. Demo Health Insurance" onChange={e => setName(e.target.value)} />
        <Input label="Contact" maxLength={200} value={contact} error={fieldErrors.contact}
          placeholder="e.g. support@demo-payer.local" onChange={e => setContact(e.target.value)} />
        <div className="dialog-actions">
          <Button variant="secondary" disabled={saving} onClick={() => setDialogOpen(false)}>Cancel</Button>
          <Button type="submit" busy={saving}>{editing ? 'Save changes' : 'Create payer'}</Button>
        </div>
      </form>
    </Dialog>

    <ConfirmDialog
      open={Boolean(deleteTarget)}
      onClose={() => { if (!deleting) setDeleteTarget(null); }}
      onConfirm={handleDelete}
      busy={deleting}
      destructive
      title={`Delete payer "${deleteTarget?.name}"?`}
      description={deleteError || 'Payers referenced by insurance plans, encounters, payer rules, or rate references cannot be deleted.'}
      confirmLabel="Delete payer"
    />
  </>;
}
