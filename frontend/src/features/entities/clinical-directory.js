'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useApiQuery } from '@/hooks/use-api-query';
import { useAuth } from '@/context/auth-context';
import { useToast } from '@/context/toast-context';
import { Button, Input } from '@/components/ui/controls';
import { Card } from '@/components/ui/surfaces';
import { PageHeader, ContextDrawer } from '@/components/layout/workbench';
import { FetchState, useAction } from '@/features/records/shared';
import { Back, DeleteAction, Directory, Facts, Failure, formValues } from './directory';
import s from './directory.module.css';

const definitions = {
  patient: {
    title:'Patients', description:'Manage demographics and insurance membership.',
    fields:[
      { key:'name', label:'Name', minLength:2, maxLength:120 },
      { key:'dob', label:'Date of birth', type:'date', render:r => r.dob.slice(0,10) },
      { key:'gender', label:'Gender', maxLength:50 },
      { key:'memberId', label:'Member ID', maxLength:100, hint:'Use the identifier on the insurance plan. It can be shared.' },
    ],
  },
  provider: {
    title:'Providers', description:'Find clinicians by name, NPI or specialty.',
    fields:[
      { key:'name', label:'Name', minLength:2, maxLength:120 },
      { key:'npi', label:'NPI', minLength:10, maxLength:10, pattern:'[0-9]{10}', inputMode:'numeric', hint:'Exactly ten digits, including leading zeros.' },
      { key:'specialty', label:'Specialty', minLength:2, maxLength:120 },
    ],
  },
};

export function ClinicalDirectory({ kind }) {
  const [id,setId] = useState(null);
  const [editing,setEditing] = useState(false);
  const { title, description, fields } = definitions[kind];
  const path = `/${kind}s`;
  const details = useApiQuery(id ? `${path}/${id}` : null);
  const row = details.data?.[kind];
  const back = () => { setId(null); setEditing(false); };
  if (!id && !editing) return <Directory title={title} path={path} description={description}
    columns={[{ key:'id',label:'ID' },...fields]} open={setId}
    create={{ label:`Add ${kind}`, onClick:() => setEditing(true) }}
    filters={<>
      <Input label={kind === 'patient' ? 'Name or member ID' : 'Name or NPI'} type="search" name="search" maxLength={100}/>
      {kind === 'patient' ? <Input label="Gender" name="gender" maxLength={50}/> : <Input label="Specialty" name="specialty" maxLength={120}/>}
    </>}/>;
  return <>
    <PageHeader title={editing ? `${id ? 'Edit' : 'Add'} ${kind}` : `${title} · #${id}`} description={description}>
      <Back onClick={back}>{title}</Back>
      {row && <ContextDrawer title="Linked encounters"><Related kind={kind} id={id}/></ContextDrawer>}
    </PageHeader>
    <div className={s.stack}><Card className={s.form}>
      <FetchState query={details}/>
      {editing && (!id || row) && <Editor kind={kind} row={row} fields={fields}
        cancel={() => setEditing(false)} done={saved => { setEditing(false); setId(saved.id); details.reload(); }}/>}
      {!editing && row && <>
        <h2>{row.name}</h2>
        <Facts values={Object.fromEntries(fields.map(f => [f.label,f.render ? f.render(row) : row[f.key]]))}/>
        <div className={s.row}>
          <Button onClick={() => setEditing(true)}>Edit {kind}</Button>
          <Link className="button button-secondary" href={`/encounters?new=1&${kind}Id=${id}`}>New encounter</Link>
          <DeleteAction kind={kind} id={id} done={back}/>
        </div>
      </>}
    </Card></div>
  </>;
}

function Related({ kind,id }) {
  const query = useApiQuery('/encounters',{ [`${kind}Id`]:id,limit:5 });
  return <>
    <FetchState query={query}/>
    {query.meta && <p>{query.meta.total} linked encounters</p>}
    {query.data?.map(e => <Link key={e.id} href={`/encounters?encounterId=${e.id}`}>
      #{e.id} · {e.encounterDate.slice(0,10)} · {e.status.replaceAll('_',' ')}
    </Link>)}
  </>;
}

function Editor({ kind,row,fields,cancel,done }) {
  const { api } = useAuth();
  const { run,busy,error } = useAction();
  const notify = useToast();
  function submit(event) {
    event.preventDefault();
    const body = formValues(event.currentTarget);
    run(async () => {
      for (const field of fields) {
        if (body[field.key].length < (field.minLength || 1)) throw Error(`Check ${field.label.toLowerCase()}. Blank spaces do not count.`);
      }
      const { data } = await api(`/${kind}s${row ? `/${row.id}` : ''}`,{ method:row ? 'PATCH':'POST',body });
      notify(`${kind === 'patient' ? 'Patient' : 'Provider'} saved.`,'success');
      done(data[kind]);
    });
  }
  return <form onSubmit={submit} className={s.form}>
    <fieldset disabled={busy} className={s.facts}>
      {fields.map(({ key,render,...props }) => <Input {...props} name={key} key={key} required
        max={key === 'dob' ? new Date().toISOString().slice(0,10) : undefined}
        defaultValue={row ? render ? render(row) : row[key] : ''}/>)}
    </fieldset>
    <Failure error={error}/>
    <div className={s.row}><Button type="submit" busy={busy}>Save {kind}</Button>
      <Button variant="secondary" disabled={busy} onClick={cancel}>Cancel</Button></div>
  </form>;
}
