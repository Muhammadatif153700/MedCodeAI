'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useAuth } from '@/context/auth-context';
import { useApiQuery } from '@/hooks/use-api-query';
import { useToast } from '@/context/toast-context';
import { PageHeader, ContextDrawer } from '@/components/layout/workbench';
import { Button, Input, Textarea } from '@/components/ui/controls';
import { Card, DataTable, Pagination, StatusBadge } from '@/components/ui/surfaces';
import { ConfirmDialog } from '@/components/ui/dialog';
import { FetchState, positiveId, useAction, dateTime } from '@/features/records/shared';
import { Facts, Failure, formValues } from '@/features/entities/directory';
import s from '@/features/entities/directory.module.css';

const pollable = ['SUBMITTED','RESUBMITTED','IN_PROCESS','ACCEPTED','APPEALED'];
const editable = ['READY','CORRECTED','REJECTED','PENDING_INFO'];

function Snapshot({ form }) {
  return <>
    <Facts values={{
      Patient:form.patient.name, Member:form.patient.memberId, 'Date of birth':form.patient.dob,
      Gender:form.patient.gender, Provider:form.provider.name, NPI:form.provider.npi,
      Payer:form.payer.name, Plan:form.plan.name, 'Service date':form.encounter.encounterDate,
      POS:form.encounter.placeOfService, 'Validation run':form.validationRun?.id,
      'Prior authorization':form.plan.authRequired ? 'Required':'Not required by plan',
    }}/>
    <DataTable caption="Reviewed claim codes" rows={form.codes} columns={[
      {key:'codeType',label:'Family'},{key:'code',label:'Code'},{key:'description',label:'Description'},
      {key:'units',label:'Units'},{key:'modifiers',label:'Modifiers',render:r=>r.modifiers.join(', ') || '—'},
    ]}/>
  </>;
}

function ClaimForm({ id,claim,done,cancel }) {
  const preview = useApiQuery(`/encounters/${id}/claim-form`);
  const { api } = useAuth();
  const { busy,run,error } = useAction();
  function save(event) {
    event.preventDefault();
    const values = formValues(event.currentTarget);
    const body = { ...values, authorizationNumber:values.authorizationNumber || null,
      sourceVersion:preview.data.sourceVersion };
    if (claim) body.revision = claim.revision;
    run(async () => {
      const { data } = await api(claim ? `/claims/${claim.id}` : `/encounters/${id}/claims`,
        { method:claim ? 'PATCH':'POST',body });
      done(data.claim.id);
    });
  }
  return <Card className={s.form}>
    <h2>Claim preview · Encounter #{id}</h2>
    <FetchState query={preview}/>
    <Link className="underline" href={`/validation?encounterId=${id}`}>Review validation</Link>
    {preview.data && <form className={s.form} onSubmit={save}>
      <Snapshot form={preview.data.form}/>
      {preview.data.missingFields.length > 0 && <p role="alert">Missing: {preview.data.missingFields.join(', ')}</p>}
      <Input label="Authorization number" name="authorizationNumber" pattern="[A-Za-z0-9._\-]+" maxLength={64}
        required={['REJECTED','PENDING_INFO'].includes(claim?.status)}
        defaultValue={claim?.formDataJson.authorizationNumber || ''}/>
      <Textarea label="Billing note" name="billingNote" maxLength={500} defaultValue={claim?.formDataJson.billingNote || ''}/>
      <Failure error={error}/>
      <div className={s.row}>
        <Button type="submit" busy={busy} disabled={!!preview.data.missingFields.length}>
          {claim ? 'Save changes':'Prepare claim'}
        </Button>
        <Button variant="secondary" disabled={busy} onClick={preview.reload}>Refresh preview</Button>
      </div>
    </form>}
    <Button variant="secondary" disabled={busy} onClick={cancel}>Cancel</Button>
  </Card>;
}

function Detail({ claim,refresh,edit,close }) {
  const { api } = useAuth();
  const { busy,error,run } = useAction();
  const [confirm,setConfirm] = useState(false);
  const [reason,setReason] = useState('');
  const { status,revision,formDataJson:stored } = claim;
  function action(kind) {
    const body = kind==='submit' ? {revision,confirmed:true} : kind==='appeal' ? {revision,reason:reason.trim()} : {};
    setConfirm(false);
    run(async () => {
      await api(`/claims/${claim.id}/${kind}`,{ method:'POST',body });
      refresh();
    });
  }
  return <Card className={s.form}>
    <div className={s.heading}><h2>Claim #{claim.id} · Encounter #{claim.encounterId}</h2><StatusBadge>{status}</StatusBadge></div>
    <p>Revision {revision} · Simulated payer receipt: {claim.externalRef || 'Not submitted'}</p>
    {stored?.form && <Snapshot form={stored.form}/>}
    <p>Authorization: {stored?.authorizationNumber || 'None'} · Billing note: {stored?.billingNote || 'None'}</p>
    <h3>Status history</h3>
    <ol className="timeline">{claim.statusHistory.map(item=><li key={item.id}>
      <strong>{item.status}</strong> · {dateTime(item.changedAt)} · {item.note}
      {item.followUpDate && ` · Follow-up: ${item.followUpDate.slice(0,10)}`}
    </li>)}</ol>
    <Failure error={error}/>
    {status==='DENIED' && <Textarea label="Appeal reason" value={reason} onChange={e=>setReason(e.target.value)} maxLength={500}/>}
    <div className={s.row}>
      {editable.includes(status) && <Button variant="secondary" disabled={busy} onClick={edit}>Edit billing details</Button>}
      {['READY','CORRECTED'].includes(status) && <Button disabled={busy} onClick={()=>setConfirm(true)}>Submit to simulator</Button>}
      {pollable.includes(status) && <Button busy={busy} onClick={()=>action('poll')}>Poll status</Button>}
      {status==='DENIED' && <Button busy={busy} disabled={!reason.trim()} onClick={()=>action('appeal')}>Submit appeal</Button>}
      <Button variant="secondary" disabled={busy} onClick={refresh}>Refresh claim</Button>
      <Link className="button button-secondary" href={`/reports?encounterId=${claim.encounterId}`}>Reports</Link>
      <Button variant="secondary" disabled={busy} onClick={close}>Close</Button>
    </div>
    <ConfirmDialog open={confirm} onClose={()=>setConfirm(false)} onConfirm={()=>action('submit')}
      title={`Submit claim #${claim.id}, revision ${revision}?`} description="Confirm the reviewed form. This sends the claim only to the local simulated payer."
      confirmLabel="Confirm simulated submission"/>
  </Card>;
}

export function Claims({ followUp=false,initialEncounterId='' }) {
  const [page,setPage] = useState(1);
  const [search,setSearch] = useState(initialEncounterId);
  const [selected,setSelected] = useState(null);
  const [preview,setPreview] = useState(null);
  const notify = useToast();
  const id = positiveId(search);
  const list = useApiQuery(followUp ? '/claims/follow-up':'/claims',{page,limit:20,encounterId:id});
  const details = useApiQuery(selected ? `/claims/${selected}` : null);
  const claim = details.data?.claim;
  function refresh() { list.reload(); details.reload(); }
  function close() { setPreview(null); setSelected(null); }
  return <>
    <PageHeader title={followUp?'Claim follow-up':'Claims'} description="Review billing details and track the local simulated payer.">
      <ContextDrawer title="Workflow notes"><p>Review validation and codes before preparing a claim. Poll submitted claims for simulator updates. Rejected claims require corrected authorization and resubmission.</p></ContextDrawer>
    </PageHeader>
    <div className={s.stack}>
      {preview ? <ClaimForm id={preview} claim={claim} cancel={()=>{setPreview(null);refresh();}}
        done={value=>{setSelected(value);setPreview(null);refresh();notify('Claim saved.','success');}}/> :
      selected ? <><FetchState query={details}/>{details.error && <Button onClick={close}>Back to list</Button>}
        {claim && <Detail claim={claim} refresh={refresh} edit={()=>setPreview(claim.encounterId)} close={close}/>}</> :
      <Card className={s.form}>
        <div className="toolbar">
          <Input label="Encounter filter" type="number" min="1" value={search} onChange={e=>{setSearch(e.target.value);setPage(1);}}/>
          {!followUp && <Button disabled={!id} onClick={()=>setPreview(id)}>Preview claim</Button>}
          <Button variant="secondary" onClick={()=>{setSearch('');setPage(1);}}>Clear</Button>
        </div>
        <FetchState query={list}/>
        {list.data && <DataTable caption="Claims" rows={list.data} columns={[
          {key:'id',label:'Claim',render:r=><button className="table-link" onClick={()=>setSelected(r.id)}>Claim #{r.id}</button>},
          {key:'encounterId',label:'Encounter'},{key:'status',label:'Status',render:r=><StatusBadge>{r.status}</StatusBadge>},
          {key:'followUpDate',label:'Follow-up',render:r=>r.followUpDate?.slice(0,10) || '—'},
          {key:'lastChangedAt',label:'Updated',render:r=>r.lastChangedAt ? dateTime(r.lastChangedAt):'—'},
        ]}/>}
        <Pagination meta={list.meta} onPage={setPage}/>
      </Card>}
    </div>
  </>;
}
