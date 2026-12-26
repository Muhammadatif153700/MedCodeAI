'use client';

import { useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { Plus, Pencil, Trash2 } from 'lucide-react';
import { useAuth } from '@/context/auth-context';
import { useToast } from '@/context/toast-context';
import { useApiQuery } from '@/hooks/use-api-query';
import {
  selectLibraryPage,
  selectLibrarySearch,
  setLibraryPage,
  setLibrarySearch,
} from '@/store/libraries-slice';
import { Button, IconButton, Input, SearchField, Textarea } from '@/components/ui/controls';
import { DataTable, EmptyState, ErrorState, Pagination, Skeleton, StatusBadge } from '@/components/ui/surfaces';
import { ConfirmDialog, Dialog } from '@/components/ui/dialog';
import { encodeCodeParam, errorSummary, extractFieldErrors, normalizeUpperCode } from '@/features/payers/helpers';
import styles from '@/features/payers/shared.module.css';

export function CodeLibraryPanel({ endpoint, catalogKey = 'default', label, codePlaceholder, descriptionHint }) {
  const { user, api } = useAuth();
  const notify = useToast();
  const dispatch = useDispatch();
  const isAdmin = user?.role === 'ADMIN';

  // Search text and page live in the libraries slice, keyed per catalog, so
  // switching tabs keeps each catalog's filter without duplicating state.
  const search = useSelector(state => selectLibrarySearch(state, catalogKey));
  const page = useSelector(state => selectLibraryPage(state, catalogKey));
  const setSearch = value => dispatch(setLibrarySearch({ catalog: catalogKey, search: value }));
  const setPage = value => dispatch(setLibraryPage({ catalog: catalogKey, page: value }));

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [code, setCode] = useState('');
  const [description, setDescription] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  const { data, meta, error, loading, reload } = useApiQuery(endpoint, {
    page,
    limit: 20,
    ...(search.trim() ? { search: search.trim() } : {}),
  });
  const rows = Array.isArray(data) ? data : [];

  function openCreate() {
    setEditing(null);
    setCode('');
    setDescription('');
    setFieldErrors({});
    setFormError('');
    setDialogOpen(true);
  }

  function openEdit(row) {
    setEditing(row);
    setCode(row.code ?? '');
    setDescription(row.description ?? '');
    setFieldErrors({});
    setFormError('');
    setDialogOpen(true);
  }

  async function handleSubmit(event) {
    event.preventDefault();
    const local = {};
    const trimmedCode = normalizeUpperCode(code);
    const trimmedDesc = description.trim();
    if (!editing && (!trimmedCode || trimmedCode.length > 64)) {
      local.code = 'Code is required (1–64 characters).';
    }
    if (!trimmedDesc || trimmedDesc.length > 500) {
      local.description = 'Description is required (1–500 characters).';
    }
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
        await api(`${endpoint}/${encodeCodeParam(editing.code)}`, {
          method: 'PATCH',
          body: { description: trimmedDesc },
        });
        notify(`Updated ${label} code ${editing.code}.`, 'success');
      } else {
        await api(endpoint, {
          method: 'POST',
          body: { code: trimmedCode, description: trimmedDesc },
        });
        notify(`Added ${label} code ${trimmedCode}.`, 'success');
      }
      setDialogOpen(false);
      reload();
    } catch (err) {
      setFieldErrors(extractFieldErrors(err));
      setFormError(errorSummary(err, `Could not save ${label} code.`));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError('');
    try {
      await api(`${endpoint}/${encodeCodeParam(deleteTarget.code)}`, { method: 'DELETE' });
      notify(`Deleted ${label} code ${deleteTarget.code}.`, 'success');
      setDeleteTarget(null);
      reload();
    } catch (err) {
      setDeleteError(errorSummary(err, `Could not delete ${label} code.`));
    } finally {
      setDeleting(false);
    }
  }

  const columns = [
    { key: 'code', label: 'Code', render: row => <code>{row.code}</code> },
    { key: 'description', label: 'Description' },
    ...(isAdmin ? [{
      key: 'actions',
      label: 'Actions',
      render: row => (
        <div className={styles.rowActions}>
          <IconButton label={`Edit ${label} ${row.code}`} onClick={() => openEdit(row)}><Pencil size={15} /></IconButton>
          <IconButton label={`Delete ${label} ${row.code}`} onClick={() => { setDeleteError(''); setDeleteTarget(row); }}><Trash2 size={15} /></IconButton>
        </div>
      ),
    }] : []),
  ];

  return <>
    <div className={styles.sectionHeader}>
      <div>
        <h2>{label}</h2>
        <p>{descriptionHint}</p>
      </div>
      {isAdmin ? (
        <Button onClick={openCreate}><Plus size={16} aria-hidden="true" /> Add {label.replace(/ codes$/i, '')}</Button>
      ) : (
        <StatusBadge tone="neutral">Read-only</StatusBadge>
      )}
    </div>

    <div className={styles.toolbar}>
      <div className={styles.toolbarSearch}>
        <SearchField
          label={`Search ${label}`}
          placeholder="Search by code or description…"
          value={search}
          onChange={value => setSearch(value)}
        />
      </div>
    </div>

    {loading ? (
      <Skeleton label={`Loading ${label}`} rows={5} />
    ) : error?.status === 403 ? (
      <ErrorState title="Access denied" message={error.message} />
    ) : error ? (
      <ErrorState title={`Could not load ${label}`} message={errorSummary(error)} onRetry={reload} />
    ) : !rows.length ? (
      <EmptyState
        title={`No ${label} found`}
        description={search ? 'Try changing your search term.' : `No ${label} entries exist in the database yet.`}
        action={isAdmin ? <Button onClick={openCreate}><Plus size={16} aria-hidden="true" /> Add entry</Button> : undefined}
      />
    ) : <>
      <DataTable caption={label} columns={columns} rows={rows} rowKey={row => row.code} />
      <Pagination meta={meta} onPage={setPage} busy={loading} />
    </>}

    <Dialog open={dialogOpen} onClose={() => { if (!saving) setDialogOpen(false); }} title={editing ? `Edit ${label}: ${editing.code}` : `Add ${label}`}>
      <form className={styles.dialogBody} onSubmit={handleSubmit} noValidate>
        {formError && <div className={styles.dangerBanner} role="alert">{formError}</div>}
        <Input
          label="Code *"
          maxLength={64}
          value={code}
          disabled={Boolean(editing)}
          error={fieldErrors.code}
          placeholder={codePlaceholder}
          hint={editing ? 'Code identifiers cannot be changed after creation.' : 'Normalized to uppercase on save.'}
          onChange={e => setCode(e.target.value)}
        />
        <Textarea
          label="Description *"
          maxLength={500}
          value={description}
          error={fieldErrors.description}
          placeholder="Enter synthetic or official code description…"
          hint={`${description.trim().length}/500 characters`}
          onChange={e => setDescription(e.target.value)}
        />
        <div className="dialog-actions">
          <Button variant="secondary" disabled={saving} onClick={() => setDialogOpen(false)}>Cancel</Button>
          <Button type="submit" busy={saving}>{editing ? 'Save description' : 'Create code'}</Button>
        </div>
      </form>
    </Dialog>

    <ConfirmDialog
      open={Boolean(deleteTarget)}
      onClose={() => { if (!deleting) setDeleteTarget(null); }}
      onConfirm={handleDelete}
      busy={deleting}
      destructive
      title={`Delete ${deleteTarget?.code}?`}
      description={deleteError || 'Codes referenced by coding suggestions, claim-edit rules, or rate references cannot be deleted.'}
      confirmLabel="Delete code"
    />
  </>;
}
