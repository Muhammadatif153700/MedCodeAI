'use client';

import { useState } from 'react';
import { useApiQuery } from '@/hooks/use-api-query';
import { useAuth } from '@/context/auth-context';
import { useToast } from '@/context/toast-context';
import { Button, Input, Select } from '@/components/ui/controls';
import { Pagination } from '@/components/ui/surfaces';
import { FetchState, positiveId, useAction } from '@/features/records/shared';
import { Failure, formValues } from '@/features/entities/directory';
import s from '@/features/entities/directory.module.css';

function option(row) {
  const identifier = row.memberId || row.npi || row.specialty;
  return `#${row.id} · ${row.name}${identifier ? ` · ${identifier}` : ''}`;
}

function Lookup({ label,path,selected,choose,payerId }) {
  const [page,setPage] = useState(1);
  const [search,setSearch] = useState('');
  const [term,setTerm] = useState('');
  const query = useApiQuery(path,{ page, limit:25, search, payerId });
  const rows = (query.data || []).filter(row => !payerId || row.payerId === payerId);
  const find = () => { setPage(1); setSearch(term.trim()); };
  return <div className={s.picker}>
    <Select label={label} required value={selected?.id || ''} disabled={!path}
      onChange={e => choose(rows.find(row => row.id === Number(e.target.value)) || null)}>
      <option value="">{path ? `Select ${label.toLowerCase()}` : 'Select a payer first'}</option>
      {selected && !rows.some(row => row.id === selected.id) && <option value={selected.id}>{option(selected)}</option>}
      {rows.map(row => <option key={row.id} value={row.id}>{option(row)}</option>)}
    </Select>
    {path && <>
      <FetchState query={query}/>
      {query.data && !rows.length && <p>No matching entries.</p>}
      <div className={s.find}>
        <Input label={`Find ${label.toLowerCase()}`} type="search" maxLength={100} value={term} onChange={e => setTerm(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); find(); } }}/>
        <Button variant="secondary" aria-label={`Find ${label.toLowerCase()} matches`} onClick={find}>Find</Button>
      </div>
      {query.meta?.totalPages > 1 && <Pagination meta={query.meta} onPage={setPage}/>}
    </>}
  </div>;
}

export function EncounterEditor({ encounter, params, done, cancel }) {
  const patientId = positiveId(params.get('patientId'));
  const providerId = positiveId(params.get('providerId'));
  const patient = useApiQuery(!encounter && patientId ? `/patients/${patientId}` : null);
  const provider = useApiQuery(!encounter && providerId ? `/providers/${providerId}` : null);
  if (patient.loading || patient.error || provider.loading || provider.error) return <>
    <FetchState query={patient}/><FetchState query={provider}/><Button onClick={cancel}>Cancel</Button>
  </>;
  return <Form initial={encounter || { patient:patient.data?.patient,provider:provider.data?.provider }} done={done} cancel={cancel}/>;
}

function Form({ initial,done,cancel }) {
  const [patient,setPatient] = useState(initial.patient);
  const [provider,setProvider] = useState(initial.provider);
  const [payer,setPayer] = useState(initial.payer);
  const [plan,setPlan] = useState(initial.plan);
  const { run,busy,error } = useAction();
  const { api } = useAuth();
  const notify = useToast();
  function submit(event) {
    event.preventDefault();
    const { encounterDate,placeOfService } = formValues(event.currentTarget);
    run(async () => {
      if (!patient || !provider || !payer || !plan || plan.payerId !== payer.id) throw Error('Select a patient, provider and a plan belonging to the selected payer.');
      const body = { patientId:patient.id,providerId:provider.id,payerId:payer.id,planId:plan.id,encounterDate,placeOfService };
      const { data } = await api(initial.id ? `/encounters/${initial.id}` : '/encounters',
        { method:initial.id ? 'PATCH':'POST',body });
      notify('Encounter saved.','success');
      done(data.encounter.id);
    });
  }
  return <form onSubmit={submit} className={s.form}>
    <fieldset disabled={busy} className={s.form}>
      <div className={s.filters}>
        <Input name="encounterDate" required label="Encounter date" type="date" defaultValue={initial.encounterDate?.slice(0,10)}/>
        <Input name="placeOfService" required label="Place of service" maxLength={50} pattern=".*\S.*"
          placeholder="Use a two-digit POS for rate lookup" defaultValue={initial.placeOfService}/>
      </div>
      <div className={s.lookups}>
        <Lookup path="/patients" label="Patient" selected={patient} choose={setPatient}/>
        <Lookup path="/providers" label="Provider" selected={provider} choose={setProvider}/>
        <Lookup path="/payers" label="Payer" selected={payer} choose={p => { setPayer(p); setPlan(null); }}/>
        <Lookup key={payer?.id || 0} path={payer ? '/payers/plans' : null} label="Insurance plan" payerId={payer?.id} selected={plan} choose={setPlan}/>
      </div>
      {(patient || provider || plan) && <div className={s.notice}>
        {patient && <p><strong>Patient:</strong> {option(patient)}</p>}
        {provider && <p><strong>Provider:</strong> {option(provider)} · {provider.specialty}</p>}
        {plan && <p><strong>Coverage:</strong> {payer.name} · {plan.name} · Prior authorization {plan.authRequired ? 'required' : 'not required by plan'}</p>}
      </div>}
    </fieldset>
    <Failure error={error}/>
    <div className={s.row}>
      <Button type="submit" busy={busy} disabled={!plan || !patient || !provider}>Save encounter</Button>
      <Button disabled={busy} variant="secondary" onClick={cancel}>Cancel</Button>
    </div>
  </form>;
}
