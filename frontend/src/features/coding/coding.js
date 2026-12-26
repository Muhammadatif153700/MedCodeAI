'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { ScanLine, RefreshCw, ArrowRight } from 'lucide-react';
import { useAuth } from '@/context/auth-context';
import {
  initCodingPicker,
  openCodingRecord,
  selectCodingPicker,
  selectCodingSuggestion,
  selectCodingWorkbench,
  setCodingCategory,
  setCodingDrawer,
  setCodingFilters,
  setCodingPage,
  setCodingReviewFilter,
} from '@/store/coding-slice';
import { setSelectedEncounter } from '@/store/workflow-slice';
import { useToast } from '@/context/toast-context';
import { useApiQuery } from '@/hooks/use-api-query';
import { PageHeader, ContextDrawer } from '@/components/layout/workbench';
import { Button, Input, Select } from '@/components/ui/controls';
import { ConfirmDialog } from '@/components/ui/dialog';
import { Card, EmptyState, ErrorState, Pagination } from '@/components/ui/surfaces';
import { Badge, dateTime, EncounterInfo, FetchState, fileName, permissions, positiveId,
  RecordLink, recordUrl, useAction } from '@/features/records/shared';
import styles from '@/features/records/workflow.module.css';
import { Clinical, Evidence, Suggestions } from './suggestions';
import { pending, useEncounterReview } from './workflow';

export function Coding({ review = false }) {
  const params = useSearchParams();
  const { user } = useAuth();
  const access = permissions(user.role);
  const encounterId = positiveId(params.get('encounterId'));
  const id = positiveId(params.get('recordId'));
  if (!id) return <Picker key={encounterId} initial={encounterId} review={review} access={access}/>;
  return <Workbench key={id} id={id} review={review} access={access}/>;
}

function QueueItem({ record }) {
  const query = useApiQuery(`/coding/records/${record.id}/analyses`);
  const items = query.data?.analyses.flatMap(a => a.codingSuggestions) || [];
  const outstanding = items.filter(i => pending(i) || (i.reviewStatus === 'ACCEPTED' && i.modifiers.some(pending)));
  return <div>
    <FetchState query={query}/>
    {query.data && <Link href={recordUrl('review',record)}>
      <strong>{fileName(record)} · Encounter #{record.encounterId}</strong>
      <span>{outstanding.length} of {items.length} suggestions need review</span>
      {outstanding.map(i => <span key={i.id}>{i.codeType} · {i.description}</span>)}
    </Link>}
  </div>;
}

function Picker({ initial, review, access }) {
  const dispatch = useDispatch();
  const filters = useSelector(selectCodingPicker);
  // Seed the slice from the URL/deep-link only when the review mode or the
  // linked encounter changes; later filter edits are plain Redux actions.
  useEffect(() => {
    dispatch(initCodingPicker({ encounterId: initial || '', status: review ? 'ANALYZED' : '', review }));
  }, [dispatch, initial, review]);
  const query = useApiQuery('/records', {
    encounterId: filters.encounterId,
    status: filters.status,
    page: filters.page,
    limit: 6,
  });
  return <>
    <PageHeader title={review ? 'Human Coding Review' : 'Coding Analysis'}
      description={review ? 'Check outstanding suggestions and modifiers by record.' : 'Select a document to analyze or inspect a saved result.'}>
      {!review && access.write && <Link className="button button-secondary" href={`/records?upload=1${filters.encounterId ? `&encounterId=${filters.encounterId}` : ''}`}>Upload record</Link>}
    </PageHeader>
    <Card className={styles.flow}>
      <form className={styles.filters} onSubmit={event => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        dispatch(setCodingFilters({ encounterId: form.get('encounterId'), status: review ? 'ANALYZED' : form.get('status') }));
      }}>
        <Input label="Encounter ID" name="encounterId" type="number" min="1" defaultValue={initial || ''}/>
        {!review && <Select label="Analysis status" name="status">
          <option value="">All records</option><option value="UPLOADED">Uploaded</option>
          <option value="ANALYZED">Analyzed</option><option value="ANALYZING">Analyzing</option><option value="FAILED">Failed</option>
        </Select>}
        <Button type="submit">Find records</Button>
      </form>
      <FetchState query={query}/>
      {query.data && <>
        {!query.data.length && <EmptyState title="No matching records" description={review ? 'Records appear after analysis completes.' : 'Check the filters or upload a new record.'}/>}
        <div className={styles.queue}>
          {query.data.map(record => review ? <QueueItem key={record.id} record={record}/> :
            <Link key={record.id} href={recordUrl('coding',record)}>
              <strong>{fileName(record)}</strong><span>Encounter #{record.encounterId}</span>
              <small>{dateTime(record.createdAt)}</small><Badge status={record.status}/>
            </Link>)}
        </div>
        <Pagination meta={query.meta} onPage={page => dispatch(setCodingPage(page))}/>
      </>}
    </Card>
  </>;
}

function Workbench({ id, review, access }) {
  const { api } = useAuth();
  const notify = useToast();
  const dispatch = useDispatch();
  const workbench = useSelector(selectCodingWorkbench);
  const { selectedSuggestionId: selected, category, reviewFilter: filter, drawerOpen: drawer } = workbench;
  const [confirm, setConfirm] = useState(false);
  const [revision,setRevision] = useState(0);
  const { run,busy,error } = useAction();
  // Reset suggestion/category/filter/drawer whenever a different record opens.
  useEffect(() => { dispatch(openCodingRecord(Number(id))); }, [dispatch, id]);
  const details = useApiQuery(`/records/${id}`);
  const record = details.data?.record;
  const history = useApiQuery(`/coding/records/${id}/analyses`);
  const encounter = useApiQuery(record && access.encounter ? `/encounters/${record.encounterId}` : null);
  const context = encounter.data?.encounter;
  const runs = history.data?.analyses;
  const analysis = runs?.find(a => a.status === 'ANALYZED');
  const items = analysis?.codingSuggestions || [];
  const evidence = items.find(i => i.id === selected) || items[0];
  const recordEncounterId = record?.encounterId;
  useEffect(() => {
    if (recordEncounterId) dispatch(setSelectedEncounter(recordEncounterId));
  }, [dispatch, recordEncounterId]);
  const overall = useEncounterReview(analysis && record?.encounterId,revision);
  const canRun = !review && access.write && ['OPEN','CODING_IN_PROGRESS'].includes(context?.status)
    && ['UPLOADED','FAILED'].includes(record?.status) && runs && !analysis;
  const canDecide = review && access.review && (access.encounter ? context?.status === 'CODING_IN_PROGRESS' : true);
  const picker = review ? '/review' : '/coding';
  function refresh() {
    details.reload();
    history.reload();
    encounter.reload();
    setRevision(n => n+1);
  }
  function analyze() {
    setConfirm(false);
    run(async () => {
      try {
        await api(`/coding/records/${id}/analyze`, { method:'POST' });
        notify('Analysis saved.', 'success');
      } finally { refresh(); }
    });
  }
  return <>
    <PageHeader title={`${review ? 'Human Coding Review' : 'Coding Analysis'} · #${id}`}
      description={record && `Encounter #${record.encounterId} · ${fileName(record)}`}>
      <ContextDrawer title="Why this code?" defaultOpen open={drawer} onOpenChange={open => dispatch(setCodingDrawer(open))}>
        {evidence ? <Evidence item={evidence}/> : <p>No supporting evidence selected.</p>}
      </ContextDrawer>
    </PageHeader>
    <div className={styles.flow}>
      <Card className={styles.flow}>
        <div className={styles.heading}>
          <Link className="underline" href={picker}>Choose another record</Link>
          <Button variant="secondary" disabled={busy} onClick={refresh}><RefreshCw size={15}/> Refresh</Button>
        </div>
        <FetchState query={details}/><FetchState query={encounter}/><FetchState query={history}/>
        {record && <>
          <div className={styles.row}>
            <Badge status={busy ? 'ANALYZING' : record.status}/>
            <RecordLink path="records" record={record}>Record details</RecordLink>
            {review && <RecordLink path="coding" record={record}>Analysis</RecordLink>}
            {!review && access.review && analysis && <RecordLink path="review" record={record}>Review codes</RecordLink>}
          </div>
          <EncounterInfo encounter={context}/>
          {runs?.length > 0 && <details><summary>Analysis history ({runs.length})</summary>
            {runs.map(a => <p key={a.id}>#{a.id} · {dateTime(a.createdAt)} · {a.status}{a.modelName !== 'pending' && ` · ${a.modelName}`}</p>)}
          </details>}
          {busy || record.status === 'ANALYZING' ? <p role="status">Analysis in progress. {busy ? 'Waiting for the backend…' : 'Refresh to check the saved result.'}</p>
            : canRun ? <>
              <p>{record.status === 'FAILED' ? 'The last attempt failed. Check the file and provider before retrying.' : 'Check the source document before sending it for analysis.'}</p>
              <Button onClick={() => setConfirm(true)}><ScanLine size={18}/>{record.status === 'FAILED' ? 'Retry analysis' : 'Analyze document'}</Button>
            </> : !analysis && runs && <p>No completed analysis. An administrator or coder can analyze eligible records on an open encounter or one in coding.</p>}
        </>}
        {error && !analysis && <ErrorState title={`Analysis not confirmed · ${error.code || 'Request failed'}`}
          message={`${error.message} Refresh the saved status before trying again. No request will be replayed automatically.`}/>}
        <ConfirmDialog open={confirm} title="Analyze this record?" description="Only send approved synthetic content to the configured AI provider. Suggestions require independent human review."
          onClose={() => setConfirm(false)} onConfirm={analyze} busy={busy} confirmLabel="Start analysis"/>
      </Card>
      {record && analysis && <>
        <Clinical analysis={analysis}/>
        <Suggestions items={items} review={review} canDecide={canDecide} refresh={refresh}
          category={category} setCategory={value => dispatch(setCodingCategory(value))}
          filter={filter} setFilter={value => dispatch(setCodingReviewFilter(value))}
          show={item => { dispatch(selectCodingSuggestion(item.id)); dispatch(setCodingDrawer(true)); }}/>
        <Card className={styles.flow}>
          <h2>Encounter #{record.encounterId} · Review progress</h2>
          <FetchState query={overall}/>
          {overall.data && <Progress data={overall.data} encounter={context} access={access}/>}
        </Card>
      </>}
    </div>
  </>;
}

function Progress({ data, encounter, access }) {
  const { remaining, total, approved } = data;
  const ready = !remaining && approved > 0;
  return <>
    <p>{total-remaining} of {total} code and modifier decisions recorded across this encounter · {approved} approved codes</p>
    {!!total && <progress className={styles.progress} aria-label="Completed decisions" value={total-remaining} max={total}/>}
    {!ready ? <p>{remaining ? 'Finish all pending code and modifier reviews before validation.' : 'At least one accepted or edited code is required.'}</p>
      : !access.validate ? <p>Review complete. An administrator, coder or billing specialist can check validation eligibility.</p>
      : ['CODING_IN_PROGRESS','VALIDATED'].includes(encounter?.status) ?
        <Link className="button button-primary" href={`/validation?encounterId=${encounter.id}`}>Open claim validation <ArrowRight size={16}/></Link>
        : <p>Validation requires a verified encounter in coding or validated status.</p>}
  </>;
}
