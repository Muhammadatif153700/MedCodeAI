'use client';

import Link from 'next/link';
import { useRef, useState } from 'react';
import { useAuth } from '@/context/auth-context';
import { useApiQuery } from '@/hooks/use-api-query';
import { routeFor } from '@/lib/navigation';
import { ErrorState, Skeleton, StatusBadge } from '@/components/ui/surfaces';
import styles from './workflow.module.css';

export function permissions(role) {
  const allowed = path => routeFor(path).roles.includes(role);
  return {
    write: ['ADMIN','CODER'].includes(role),
    download: ['ADMIN','CODER','REVIEWER'].includes(role),
    remove: role === 'ADMIN',
    review: allowed('/review'),
    validate: allowed('/validation'),
    rules: ['ADMIN','BILLING_SPECIALIST'].includes(role),
    encounter: allowed('/encounters'),
  };
}

export const positiveId = value => /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : null;
export const fileName = row => `medical-record-${row.id}.${row.fileType === 'application/pdf' ? 'pdf' : 'txt'}`;
export const recordUrl = (path, record) => `/${path}?recordId=${record.id}&encounterId=${record.encounterId}`;
export const dateTime = value => new Date(value).toLocaleString();
export const readable = value => value.replaceAll('_', ' ').toLowerCase().replace(/^./, c => c.toUpperCase());

export function Badge({ status }) {
  const tone = { ACCEPTED: 'success', EDITED: 'success', ANALYZED: 'success', REJECTED: 'danger',
    FAILED: 'danger', ANALYZING: 'warning', SUGGESTED: 'warning' }[status];
  return <StatusBadge tone={tone}>{status === 'SUGGESTED' ? 'Pending' : readable(status)}</StatusBadge>;
}

export function FetchState({ query }) {
  if (query.loading) return <Skeleton />;
  if (query.error) return <ErrorState message={query.error.message} onRetry={query.reload}/>;
  return null;
}

// A synchronous lock also covers double clicks before React renders disabled buttons.
export function useAction() {
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  async function run(task) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    try { await task(); }
    catch (err) { if (err.name !== 'AbortError') setError(err); }
    finally { lock.current = false; setBusy(false); }
  }
  return { busy, error, run };
}

export function EncounterInfo({ encounter }) {
  if (!encounter) return null;
  return <dl className={styles.facts}>
    {Object.entries({ Patient: encounter.patient.name, Provider: encounter.provider.name,
      Payer: encounter.payer.name, Plan: encounter.plan.name, 'Service date': encounter.encounterDate.slice(0,10),
      Status: readable(encounter.status) }).map(([label,value]) =>
      <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
  </dl>;
}

export function PayerInfo({ encounter }) {
  const { user } = useAuth();
  const allowed = permissions(user.role).rules;
  const rules = useApiQuery(allowed && encounter ? `/payers/rules/${encounter.payerId}` : null);
  if (!encounter) return <p>Select an encounter to see its coverage.</p>;
  const relevant = rules.data?.filter(rule => (!rule.planId || rule.planId === encounter.planId)
    && rule.effectiveDate.slice(0,10) <= encounter.encounterDate.slice(0,10));
  return <>
    <section><h3>{encounter.payer.name}</h3><p>{encounter.plan.name}</p>
      <p>Prior authorization: {encounter.plan.authRequired ? 'Required' : 'Not required by plan'}</p>
    </section>
    {allowed && <>
      <h3>Policy rules</h3><FetchState query={rules}/>
      {relevant?.length === 0 && <p>No matching rules returned.</p>}
      {relevant?.map(rule => <section key={rule.id}>
        <strong>{rule.ruleType}</strong><small>Effective {rule.effectiveDate.slice(0,10)}</small>
        <pre className={styles.policy}>{JSON.stringify(rule.ruleJson, null, 2)}</pre>
      </section>)}
    </>}
  </>;
}

export function RecordLink({ path, record, children }) {
  return <Link className="button button-secondary" href={recordUrl(path,record)}>{children}</Link>;
}
