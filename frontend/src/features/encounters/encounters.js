'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowUpRight, FileUp } from 'lucide-react';
import { useAuth } from '@/context/auth-context';
import { useToast } from '@/context/toast-context';
import { useApiQuery } from '@/hooks/use-api-query';
import { routeFor } from '@/lib/navigation';
import { ContextDrawer, PageHeader } from '@/components/layout/workbench';
import { Button, Input, Select } from '@/components/ui/controls';
import { Card } from '@/components/ui/surfaces';
import { ConfirmDialog } from '@/components/ui/dialog';
import { Badge, EncounterInfo, FetchState, PayerInfo, permissions, positiveId, readable, useAction } from '@/features/records/shared';
import { Back, DeleteAction, Directory, Failure } from '@/features/entities/directory';
import s from '@/features/entities/directory.module.css';
import { EncounterEditor } from './editor';

const statuses = ['OPEN','CODING_IN_PROGRESS','VALIDATED','CLAIM_SUBMITTED','CLOSED'];
const modules = ['/records','/coding','/review','/validation','/denial-risk','/reimbursement','/claims','/reports'].map(routeFor);
const url = id => `/encounters?encounterId=${id}`;

export function Encounters() {
  const router = useRouter();
  const params = useSearchParams();
  const id = positiveId(params.get('encounterId'));
  const creating = params.get('new') === '1';
  const query = useApiQuery(id ? `/encounters/${id}` : null);
  const encounter = query.data?.encounter;
  const editing = params.has('edit') && encounter?.status === 'OPEN';
  const back = () => router.push('/encounters');
  if (!id && !creating) return <Directory title="Encounters" description="Start a visit or continue its coding and billing workflow."
    path="/encounters" open={value => router.push(url(value))}
    create={{ label:'New encounter', onClick:() => router.push('/encounters?new=1') }}
    filters={<>
      <Input label="Patient ID" name="patientId" type="number" min="1"/>
      <Input label="Provider ID" name="providerId" type="number" min="1"/>
      <Input label="Payer ID" name="payerId" type="number" min="1"/>
      <Select label="Status" name="status"><option value="">All statuses</option>
        {statuses.map(value => <option key={value} value={value}>{readable(value)}</option>)}</Select>
      <Input label="From" type="date" name="startDate"/><Input label="Through" type="date" name="endDate"/>
    </>}
    columns={[
      { key:'id',label:'ID' },{ key:'encounterDate',label:'Date',render:e => e.encounterDate.slice(0,10) },
      ...['patient','provider','payer'].map(key => ({ key,label:readable(key),render:e => e[key].name })),
      { key:'placeOfService',label:'POS' },{ key:'status',label:'Status',render:e => <Badge status={e.status}/> },
    ]}/>;
  return <>
    <PageHeader title={!id ? 'New encounter' : `${editing ? 'Edit encounter' : 'Encounter'} #${id}`}
      description="Link a patient and provider to a specific insurance plan.">
      <Back onClick={back}>Encounters</Back>
      {encounter && !editing && <ContextDrawer title="Payer snapshot"><PayerInfo encounter={encounter}/></ContextDrawer>}
    </PageHeader>
    <div className={s.stack}>
      <FetchState query={query}/>
      {(!id || editing) ? <Card>
        <EncounterEditor key={params.toString()} params={params} encounter={encounter}
          cancel={() => router.replace(id ? url(id) : '/encounters')}
          done={value => { query.reload(); router.replace(url(value)); }}/>
      </Card> : encounter && <Details key={id} record={encounter} reload={query.reload} back={back}/>}
    </div>
  </>;
}

function Details({ record, reload, back }) {
  const { api,user } = useAuth();
  const [confirm,setConfirm] = useState(false);
  const notify = useToast();
  const { busy,error,run } = useAction();
  const { id,status } = record;
  const open = status === 'OPEN';
  const canClose = (open && user.role === 'ADMIN') ||
    (status === 'CLAIM_SUBMITTED' && ['ADMIN','BILLING_SPECIALIST'].includes(user.role));
  const canUpload = (open || status === 'CODING_IN_PROGRESS') && permissions(user.role).write;
  function close() {
    run(async () => {
      try {
        await api(`/encounters/${id}/close`,{ method:'PATCH' });
        notify('Encounter closed.','success');
        reload();
      } finally { setConfirm(false); }
    });
  }
  return <>
    <Card className={s.form}>
      <div className={s.heading}><h2>Visit details</h2><Badge status={status}/></div>
      <EncounterInfo encounter={record}/>
      <p>Patient #{record.patientId} · Provider #{record.providerId} · NPI <code>{record.provider.npi}</code> · Place of service <code>{record.placeOfService}</code></p>
      <p className={s.notice}>{open ? 'Only empty open encounters can be edited or closed. An administrator can close an empty visit.' :
        status === 'CLAIM_SUBMITTED' ? 'Closure requires all claims to be paid, denied or closed.' :
        'Metadata is locked. Status changes are managed by the clinical and billing workflow.'} Linked records prevent deletion.</p>
      <div className={s.row}>
        {open && <Link className="button button-secondary" href={`${url(id)}&edit=1`}>Edit encounter</Link>}
        {canClose && <Button variant="secondary" onClick={() => setConfirm(true)}>Close encounter</Button>}
        <Button variant="secondary" onClick={reload}>Refresh</Button>
        <DeleteAction kind="encounter" id={id} done={back}/>
      </div>
      <ConfirmDialog open={confirm} busy={busy} onConfirm={close} onClose={() => setConfirm(false)}
        title={`Close encounter #${id}?`} description="This is a terminal status. The encounter cannot be reopened." confirmLabel="Confirm closure"/>
      <Failure error={error}/>
    </Card>
    <Card className={s.form}>
      <div className={s.heading}><h2>Encounter workflow</h2>
        {canUpload && <Link className="button button-primary" href={`/records?upload=1&encounterId=${id}`}><FileUp size={16}/>Upload record</Link>}
      </div>
      <p className="muted">Open a workspace for this visit. Complete coding and human review before running validation. Billing requires current, passing validation.</p>
      <div className={s.links}>{modules.filter(item => item.roles.includes(user.role)).map(({ href,title,icon:Icon }) =>
        <Link className="button button-secondary" key={href} href={`${href}?encounterId=${id}`}>
          <Icon size={17}/>{title}<ArrowUpRight size={15}/>
        </Link>)}</div>
    </Card>
  </>;
}
