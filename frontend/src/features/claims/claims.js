'use client';

import { useState } from 'react';
import { CheckCircle2, RefreshCw, Send, ShieldAlert } from 'lucide-react';
import { useApiQuery } from '@/hooks/use-api-query';
import { useAuth } from '@/context/auth-context';
import { PageHeader, ContextDrawer } from '@/components/layout/workbench';
import { Button, Input, SearchField, Textarea } from '@/components/ui/controls';
import { Card, DataTable, EmptyState, ErrorState, Pagination, Skeleton, StatusBadge } from '@/components/ui/surfaces';

const rows = data => Array.isArray(data) ? data : data?.items || [];
const tone = status => ['ACCEPTED', 'PAID', 'CLOSED'].includes(status) ? 'success' : ['REJECTED', 'DENIED'].includes(status) ? 'danger' : 'warning';

export function Claims({ followUp = false, initialEncounterId = '' }) {
  const { api } = useAuth();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState(initialEncounterId);
  const [selected, setSelected] = useState(null);
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState('');
  const [error, setError] = useState(null);
  const query = useApiQuery(followUp ? '/claims/follow-up' : '/claims', { page, limit: 20, encounterId: search || undefined });
  const details = useApiQuery(selected ? `/claims/${selected}` : null);
  async function action(kind) {
    if (!selected) return;
    setSaving(kind); setError(null);
    try {
      const claim = details.data?.claim || details.data;
      const body = kind === 'submit' ? { revision: claim.revision, confirmed: true } : kind === 'appeal' ? { revision: claim.revision, reason: message } : undefined;
      await api(`/claims/${selected}/${kind}`, { method: 'POST', body });
      details.reload(); query.reload(); setMessage('');
    } catch (err) { setError(err); } finally { setSaving(''); }
  }
  const list = rows(query.data);
  const claim = details.data?.claim || details.data;
  return <>
    <PageHeader title={followUp ? 'Claim follow-up' : 'Claims'} description={followUp ? 'Billing claims needing information or correction.' : 'Prepare, review and submit synthetic claims through the simulated payer gateway.'}>
      <ContextDrawer title="Workflow notes"><p>The payer gateway is a simulator. Submission and polling update the claim through the development workflow.</p><StatusBadge tone="warning">Simulated payer</StatusBadge></ContextDrawer>
    </PageHeader>
    <Card><div className="toolbar"><SearchField value={search} onChange={value => { setSearch(value); setPage(1); }} label="Encounter filter" placeholder="Filter by encounter ID" />{search && <Button variant="secondary" onClick={() => { setSearch(''); setPage(1); }}>Clear</Button>}</div>
      {query.loading ? <Skeleton rows={5}/> : query.error ? <ErrorState message={query.error.message} onRetry={query.reload}/> : <DataTable caption="Claims" rows={list} columns={[{ key: 'id', label: 'Claim', render: row => <button className="table-link" onClick={() => setSelected(row.id)}>{row.id}</button> }, { key: 'encounterId', label: 'Encounter' }, { key: 'status', label: 'Status', render: row => <StatusBadge tone={tone(row.status)}>{row.status}</StatusBadge> }, { key: 'followUpDate', label: 'Follow-up' }, { key: 'lastChangedAt', label: 'Updated', render: row => row.lastChangedAt ? new Date(row.lastChangedAt).toLocaleDateString() : '—' }]} rowKey={row => row.id}/>}<Pagination meta={query.meta} onPage={setPage} busy={query.loading}/></Card>
    {selected && <Card className="full"><div className="section-heading"><div><h2>Claim {selected}</h2><p className="muted">Revision {claim?.revision ?? '—'} · source version {claim?.sourceVersion || '—'}</p></div><Button variant="secondary" onClick={() => setSelected(null)}>Close</Button></div>{details.loading ? <Skeleton rows={4}/> : details.error ? <ErrorState message={details.error.message} onRetry={details.reload}/> : claim && <div className="detail-grid"><div><StatusBadge tone={tone(claim.status)}>{claim.status}</StatusBadge><p>{claim.billingNote || 'No billing note supplied.'}</p><h3>Status history</h3><ol className="timeline">{(claim.statusHistory || []).map(item => <li key={`${item.status}-${item.at}`}><strong>{item.status}</strong><small>{item.at ? new Date(item.at).toLocaleString() : ''}</small></li>)}</ol></div><div className="stack-actions">{['READY','CORRECTED'].includes(claim.status) && <Button busy={saving === 'submit'} onClick={() => action('submit')}><Send size={16}/> Confirm simulated submission</Button>}{['PENDING_INFO','REJECTED'].includes(claim.status) && <><Input label="Correction / authorization note" value={message} onChange={event => setMessage(event.target.value)} /><Button busy={saving === 'poll'} variant="secondary" onClick={() => action('poll')}><RefreshCw size={16}/> Poll status</Button></>}{claim.status === 'DENIED' && <><Textarea label="Appeal reason" value={message} onChange={event => setMessage(event.target.value)} hint="1–500 characters"/><Button busy={saving === 'appeal'} onClick={() => action('appeal')}><ShieldAlert size={16}/> Submit appeal</Button></>}{error && <ErrorState message={error.message}/>}</div></div>}</Card>}
    </>;
}
