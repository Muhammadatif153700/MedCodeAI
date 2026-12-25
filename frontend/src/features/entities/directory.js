'use client';

import { useState } from 'react';
import { ArrowLeft, Plus, RefreshCw } from 'lucide-react';
import { useApiQuery } from '@/hooks/use-api-query';
import { useAuth } from '@/context/auth-context';
import { useToast } from '@/context/toast-context';
import { PageHeader } from '@/components/layout/workbench';
import { Button } from '@/components/ui/controls';
import { Card, DataTable, EmptyState, ErrorState, Pagination } from '@/components/ui/surfaces';
import { ConfirmDialog } from '@/components/ui/dialog';
import { FetchState, useAction } from '@/features/records/shared';
import s from './directory.module.css';

export function Facts({ values }) {
  return <dl className={s.facts}>{Object.entries(values).map(([label, value]) =>
    <div key={label}><dt>{label}</dt><dd>{value ?? '—'}</dd></div>)}</dl>;
}

export function formValues(form) {
  return Object.fromEntries([...new FormData(form)].map(([k,v]) => [k,v.trim()]));
}

export function Failure({ error }) {
  if (!error) return null;
  const fields = Array.isArray(error.details) ? error.details.map(d => d.message).filter(Boolean) : [];
  return <ErrorState title={error.code?.replaceAll('_',' ') || 'Check your entries'}
    message={[error.message, ...fields].join(' ')}/>;
}

export function Directory({ title, description, path, columns, filters, create, open, pending = false }) {
  const [page,setPage] = useState(1);
  const [filter,setFilter] = useState({});
  const [issue,setIssue] = useState('');
  const query = useApiQuery(path,{ ...filter,page,limit:10 });
  function search(event) {
    event.preventDefault();
    const values = formValues(event.currentTarget);
    if (values.startDate && values.endDate && values.startDate > values.endDate) {
      setIssue('End date must be on or after the start date.');
      return;
    }
    for (const key of ['startDate','endDate']) {
      if (values[key]) values[key] = new Date(values[key]).toISOString();
    }
    setIssue('');
    setPage(1);
    setFilter(values);
  }
  const view = row => <Button variant="secondary" aria-label={`View ${title} #${row.id}`} onClick={() => open(row.id)}>View</Button>;
  return <>
    <PageHeader title={title} description={description}>
      {create && <Button variant="secondary" onClick={create.onClick}><Plus size={16}/>{create.label}</Button>}
    </PageHeader>
    <div className={s.stack}>
      <Card className={s.form}>
        <form className={s.form} onSubmit={search} onReset={() => { setFilter({}); setIssue(''); setPage(1); }}>
          <div className={s.filters}>{filters}</div>
          {issue && <p role="alert" className="field-error">{issue}</p>}
          <div className={s.row}>
            <Button type="submit">Search</Button><Button type="reset" variant="secondary">Clear filters</Button>
            <Button variant="secondary" onClick={query.reload}><RefreshCw size={15}/>Refresh</Button>
          </div>
        </form>
        <FetchState query={query}/>
        {query.data && <>
          <h2>{pending ? 'Pending requests' : title} · {query.meta.total}</h2>
          {query.data.length ? <>
            <div className={s.desktop}><DataTable caption={title} rows={query.data} columns={[...columns,{ key:'actions',label:'Details',render:view }]}/></div>
            <div className={s.mobile}>{query.data.map(row => <article key={row.id}>
              {columns.map(c => <div key={c.key}><small>{c.label}</small><span>{c.render ? c.render(row) : row[c.key]}</span></div>)}
              {view(row)}
            </article>)}</div>
          </> : <EmptyState title="No matches" description="Check your filters or clear them to start over."/>}
          <Pagination meta={query.meta} onPage={setPage}/>
        </>}
      </Card>
    </div>
  </>;
}

export function Back({ onClick, children }) {
  return <Button variant="secondary" onClick={onClick}><ArrowLeft size={16}/>{children}</Button>;
}

export function DeleteAction({ kind, id, done }) {
  const { api } = useAuth();
  const { busy, run, error } = useAction();
  const [open,setOpen] = useState(false);
  const notify = useToast();
  function remove() {
    run(async () => {
      try {
        await api(`/${kind}s/${id}`, { method:'DELETE' });
        notify('Deleted successfully.', 'success');
        done();
      } finally { setOpen(false); }
    });
  }
  return <>
    <Button variant="danger" disabled={busy} onClick={() => setOpen(true)}>Delete {kind}</Button>
    <ConfirmDialog open={open} title={`Delete ${kind} #${id}?`} confirmLabel="Delete" destructive busy={busy}
      description="This cannot be undone. Linked records prevent deletion." onClose={() => setOpen(false)} onConfirm={remove}/>
    <Failure error={error}/>
  </>;
}
