'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { Download, FileUp, Files, Trash2 } from 'lucide-react';
import { PageHeader, ContextDrawer } from '@/components/layout/workbench';
import { Button, FileUpload, Input, Select } from '@/components/ui/controls';
import { ConfirmDialog } from '@/components/ui/dialog';
import { Card, DataTable, EmptyState, ErrorState, Pagination } from '@/components/ui/surfaces';
import { AccessDenied } from '@/components/layout/route-message';
import { useAuth } from '@/context/auth-context';
import { useToast } from '@/context/toast-context';
import { useApiQuery } from '@/hooks/use-api-query';
import { recordUploadBody, saveBlob } from '@/services/api';
import { Badge, dateTime, EncounterInfo, FetchState, fileName, PayerInfo, permissions, positiveId,
  readable, RecordLink, recordUrl, useAction } from './shared';
import styles from './workflow.module.css';

export function Records() {
  const params = useSearchParams();
  const { user } = useAuth();
  const access = permissions(user.role);
  const id = positiveId(params.get('recordId'));
  const encounterId = positiveId(params.get('encounterId'));
  if (params.has('upload')) return access.write ? <Upload initial={encounterId}/> : <AccessDenied/>;
  if (id) return <Details key={id} id={id} access={access}/>;
  return <RecordList key={encounterId} encounterId={encounterId} access={access}/>;
}

function RecordList({ encounterId, access }) {
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState({ encounterId });
  const [error, setError] = useState('');
  const query = useApiQuery('/records', { ...filters, page, limit: 10 });
  function search(event) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    if (values.from && values.to && values.from > values.to) return setError('End date must follow start date.');
    if (values.from) values.from = new Date(`${values.from}T00:00:00`).toISOString();
    if (values.to) values.to = new Date(`${values.to}T23:59:59.999`).toISOString();
    setError('');
    setFilters(values);
    setPage(1);
  }
  return <>
    <PageHeader title="Medical Records" description="Find a clinical document or start coding an encounter.">
      {access.write && <Link className="button button-secondary" href={`/records?upload=1${filters.encounterId ? `&encounterId=${filters.encounterId}` : ''}`}>
        <FileUp size={16}/> Upload record</Link>}
    </PageHeader>
    <Card className={styles.flow}>
      <form className={styles.flow} onSubmit={search}>
        <div className={styles.filters}>
          <Input type="number" min="1" label="Encounter ID" name="encounterId" defaultValue={encounterId || ''}/>
          <Input type="number" min="1" label="Patient ID" name="patientId"/>
          <Select label="Analysis status" name="status"><option value="">All statuses</option>
            {['UPLOADED','ANALYZING','ANALYZED','FAILED'].map(s => <option value={s} key={s}>{readable(s)}</option>)}
          </Select>
          <Input type="date" name="from" label="Uploaded from"/>
          <Input type="date" name="to" label="Through"/>
        </div>
        {error && <ErrorState title="Check dates" message={error}/>}
        <div className={styles.row}><Button type="submit">Search</Button>
          <Button variant="secondary" type="reset" onClick={() => { setFilters({ encounterId }); setPage(1); setError(''); }}>Reset</Button>
          <Button variant="secondary" onClick={query.reload}>Refresh</Button>
        </div>
      </form>
      <FetchState query={query}/>
      {query.data && <>
        <h2>Records · {query.meta.total}</h2>
        {query.data.length ? <>
          <div className={styles.mobileList}>
            {query.data.map(row => <article key={row.id} className={styles.suggestion}>
              <div className={styles.heading}><strong>{fileName(row)}</strong><Badge status={row.status}/></div>
              <span>Encounter #{row.encounterId} · {row.fileType === 'application/pdf' ? 'PDF' : 'TXT'}</span>
              <small>Uploaded {dateTime(row.createdAt)}</small>
              <div className={styles.row}>
                <RecordLink path="records" record={row}>Details</RecordLink>
                <RecordLink path="coding" record={row}>Coding</RecordLink>
              </div>
            </article>)}
          </div>
          <div className={styles.desktopList}><DataTable caption="Medical records" rows={query.data} columns={[
          { key:'id', label:'Document', render:r => <Link className="underline" href={recordUrl('records',r)}>{fileName(r)}</Link> },
          { key:'fileType', label:'Type', render:r => r.fileType === 'application/pdf' ? 'PDF' : 'TXT' },
          { key:'encounterId', label:'Encounter' }, { key:'createdAt', label:'Uploaded', render:r => dateTime(r.createdAt) },
          { key:'status', label:'Analysis', render:r => <Badge status={r.status}/> },
          { key:'actions', label:'Workflow', render:r => <RecordLink path="coding" record={r}>Coding</RecordLink> },
        ]}/></div></> : <EmptyState icon={Files} title="No matching records" description="Check the IDs, status and upload dates."/>}
        <Pagination meta={query.meta} onPage={setPage}/>
      </>}
    </Card>
  </>;
}

function EncounterPicker({ id, onSelect, move = false, selectedStatus }) {
  const [filter, setStatus] = useState('OPEN');
  const status = selectedStatus === 'CODING_IN_PROGRESS' ? selectedStatus : filter;
  const [page, setPage] = useState(1);
  const list = useApiQuery('/encounters', { page, limit: 20, status });
  return <div className={styles.flow}>
    <div className={styles.filters}>
      {!move && <Select label="Encounter status" value={status} onChange={event => {
        setStatus(event.target.value); setPage(1); onSelect(null);
      }}><option value="OPEN">Open</option><option value="CODING_IN_PROGRESS">Coding in progress</option></Select>}
      <Select label={move ? 'New open encounter' : 'Patient / encounter'} value={id || ''} onChange={e => onSelect(positiveId(e.target.value))}>
        <option value="">Select encounter</option>
        {id && !list.data?.some(e => e.id === id) && <option value={id}>Encounter #{id}</option>}
        {list.data?.map(e => <option key={e.id} value={e.id}>#{e.id} · {e.patient.name} · {e.encounterDate.slice(0,10)}</option>)}
      </Select>
    </div>
    <FetchState query={list}/>
    {list.data?.length === 0 && <p>No encounters with this status.</p>}
    {list.meta?.totalPages > 1 && <Pagination meta={list.meta} onPage={p => { setPage(p); onSelect(null); }}/>}
  </div>;
}

function invalidFile(file) {
  if (!file) return '';
  if (!/\.(txt|pdf)$/i.test(file.name) || file.name.length > 160 || /[\\/]/.test(file.name)) return 'Choose a TXT or PDF with a name of at most 160 characters.';
  if (!file.size || file.size > 10 * 1024 * 1024) return 'File must be 1 byte to 10 MiB.';
  return '';
}

async function validateContents(file) {
  if (/\.pdf$/i.test(file.name)) {
    if (await file.slice(0,5).text() !== '%PDF-') throw Error('Invalid PDF signature. Choose a text-based PDF.');
  } else {
    const text = await file.text();
    if (text.includes('\uFFFD') || text.includes('\0')) throw Error('Save the note as UTF-8 plain text.');
    if (!text.trim() || text.length > 40000) throw Error('Coding requires a non-empty note of up to 40,000 characters.');
  }
}

function Upload({ initial }) {
  const { api } = useAuth();
  const [id, setId] = useState(initial);
  const [file, setFile] = useState(null);
  const [saved, setSaved] = useState(null);
  const query = useApiQuery(id ? `/encounters/${id}` : null);
  const encounter = query.data?.encounter;
  const eligible = ['OPEN','CODING_IN_PROGRESS'].includes(encounter?.status);
  const { run, busy, error } = useAction();
  const notify = useToast();
  function upload() {
    run(async () => {
      await validateContents(file);
      const body = await recordUploadBody(id, file);
      const { data } = await api('/records', { method:'POST', body });
      setSaved(data.record);
      notify('Record uploaded.', 'success');
    });
  }
  return <>
    <PageHeader title="Upload Medical Record" description="Attach synthetic clinical notes to an existing encounter.">
      <ContextDrawer title="Payer snapshot" defaultOpen><PayerInfo encounter={encounter}/></ContextDrawer>
    </PageHeader>
    <Card className={styles.flow}>
      {!saved && <fieldset disabled={busy}><EncounterPicker id={id} onSelect={setId} selectedStatus={encounter?.status}/></fieldset>}
      <FetchState query={query}/><EncounterInfo encounter={encounter}/>
      {saved ? <>
        <h2>Upload complete</h2><p>{file.name} saved as {fileName(saved)}.</p>
        <div className={styles.row}>
          <Link className="button button-primary" href={recordUrl('coding',saved)}>Open coding analysis</Link>
          <RecordLink record={saved} path="records">Record details</RecordLink>
        </div>
      </> : <>
        {encounter && !eligible && <p>This encounter is locked. Select an open encounter or one in coding.</p>}
        <FileUpload label="Drag & drop a medical record" onChange={setFile} disabled={busy} error={invalidFile(file)}/>
        <p className="muted">UTF-8 TXT or text-based PDF. Groq supports up to 20 PDF pages and 40,000 characters. Analysis is a separate action.</p>
        {error && <ErrorState title="Upload not confirmed" message={`${error.message} Check the records list before resubmitting.`}/>}
        <Button busy={busy} disabled={!eligible || !file || !!invalidFile(file) || error?.status === 0} onClick={upload}>
          {busy ? 'Uploading…' : 'Upload document'}
        </Button>
      </>}
      <Link href="/records" className="underline">All medical records</Link>
    </Card>
  </>;
}

function Details({ id, access }) {
  const { api } = useAuth();
  const notify = useToast();
  const router = useRouter();
  const query = useApiQuery(`/records/${id}`);
  const record = query.data?.record;
  const encounter = useApiQuery(record && access.encounter ? `/encounters/${record.encounterId}` : null);
  const [target, setTarget] = useState(null);
  const [confirm, setConfirm] = useState('');
  const { run, busy, error } = useAction();
  const remove = confirm === 'delete';
  function change() {
    run(async () => {
      try {
        await api(`/records/${id}`, remove ? { method:'DELETE' } : { method:'PATCH', body:{ encounterId: target } });
        notify(remove ? 'Record deleted.' : 'Record reassigned.', 'success');
        router.replace(remove ? '/records' : `/records?recordId=${id}&encounterId=${target}`);
        if (!remove) { setTarget(null); query.reload(); }
      } finally { setConfirm(''); }
    });
  }
  return <>
    <PageHeader title={`Medical record #${id}`} description={record && `Encounter #${record.encounterId}`}>
      <Link href="/records" className="button button-secondary">All records</Link>
      {access.encounter && <ContextDrawer title="Payer snapshot"><PayerInfo encounter={encounter.data?.encounter}/></ContextDrawer>}
    </PageHeader>
    <Card className={styles.flow}>
      <FetchState query={query}/>
      {record && <>
        <div className={styles.heading}><h2>{fileName(record)}</h2><Badge status={record.status}/></div>
        <p>{record.fileType} · Uploaded {dateTime(record.createdAt)} by user #{record.uploadedBy}</p>
        <FetchState query={encounter}/><EncounterInfo encounter={encounter.data?.encounter}/>
        <div className={styles.row}>
          <RecordLink path="coding" record={record}>Coding analysis</RecordLink>
          {access.review && record.status === 'ANALYZED' && <RecordLink path="review" record={record}>Code review</RecordLink>}
          {access.download && <Button disabled={busy} onClick={() => run(async () =>
            saveBlob(await api(`/records/${id}/download`, { binary:true }),fileName(record)))}><Download size={16}/> Download</Button>}
        </div>
        {access.write && record.status === 'UPLOADED' && <>
          <h3>Reassign document</h3>
          <EncounterPicker move id={target} onSelect={setTarget}/>
          <Button variant="secondary" disabled={busy || !target || target === record.encounterId} onClick={() => setConfirm('move')}>Reassign</Button>
        </>}
        {access.remove && ['UPLOADED','FAILED'].includes(record.status) &&
          <Button variant="danger" disabled={busy} onClick={() => setConfirm('delete')}><Trash2 size={16}/> Delete record</Button>}
        {error && <ErrorState message={error.message} onRetry={error.status === 409 ? query.reload : undefined}/>}
        <ConfirmDialog open={!!confirm} busy={busy} onClose={() => setConfirm('')} onConfirm={change} destructive={remove}
          title={remove ? 'Delete record?' : 'Reassign record?'} confirmLabel={remove ? 'Delete' : 'Confirm move'}
          description={remove ? `Permanently delete ${fileName(record)}? Records with saved analyses cannot be deleted.`
            : `Move ${fileName(record)} from encounter #${record.encounterId} to #${target}?`}/>
      </>}
    </Card>
  </>;
}
