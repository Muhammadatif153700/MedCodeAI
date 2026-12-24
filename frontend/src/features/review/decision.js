'use client';

import { useState } from 'react';
import { Button, Input, Textarea } from '@/components/ui/controls';
import { Dialog } from '@/components/ui/dialog';
import { ErrorState } from '@/components/ui/surfaces';
import { useAuth } from '@/context/auth-context';
import { useToast } from '@/context/toast-context';
import { codeOf, families, pending } from '@/features/coding/workflow';
import { useAction } from '@/features/records/shared';
import styles from '@/features/records/workflow.module.css';

const labels = { ACCEPTED:'Accept', EDITED:'Edit', REJECTED:'Reject' };

export function Decisions({ item, modifier, refresh }) {
  const [status, setStatus] = useState(null);
  const blocksReject = !modifier && item.modifiers.some(pending);
  return <>
    <div className={styles.row}>
      {Object.entries(labels).map(([value,label]) => modifier && value === 'EDITED' ? null :
        <Button key={value} variant={value === 'ACCEPTED' ? 'primary' : value === 'EDITED' ? 'secondary' : 'danger'}
          disabled={value === 'REJECTED' && blocksReject} onClick={() => setStatus(value)}>
          {label}{modifier ? ` ${modifier.modifierCode}` : ''}
        </Button>)}
    </div>
    {blocksReject && <p className="muted">Decide pending modifiers before rejecting this code. Rejection locks modifier review.</p>}
    {status && <DecisionForm item={item} status={status} modifier={modifier} close={() => setStatus(null)} refresh={refresh}/>}
  </>;
}

function DecisionForm({ item, status, modifier, close, refresh }) {
  const { api } = useAuth();
  const notify = useToast();
  const { busy, error, run } = useAction();
  const edit = status === 'EDITED';
  const subject = modifier ? `modifier ${modifier.modifierCode} on ${codeOf(item)}` : codeOf(item);
  function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const body = { status };
    if (!modifier && form.get('comment')?.trim()) body.comment = form.get('comment').trim();
    if (edit) {
      body.code = form.get('code').trim().toUpperCase();
      body.units = Number(form.get('units'));
    }
    const suffix = modifier ? `/modifiers/${encodeURIComponent(modifier.modifierCode)}` : '';
    run(async () => {
      await api(`/coding/suggestions/${item.id}${suffix}/review`, { method:'PATCH', body });
      notify('Review decision saved.', 'success');
      close();
      refresh();
    });
  }
  return <Dialog open title={`${labels[status]} ${subject}`} onClose={() => { if (!busy) close(); }}>
    <form className={styles.decision} onSubmit={submit}>
      <p>{item.description}</p>
      {edit && <>
        <Input label={`${families[item.codeType]} code`} name="code" required maxLength={20} defaultValue={codeOf(item)}/>
        <Input label="Units" name="units" type="number" min={1} max={100} required defaultValue={item.units}/>
        <p>Use an existing code in this family. Saving rejects all previous modifiers.</p>
      </>}
      {!modifier && <Textarea label="Reviewer feedback (optional)" name="comment" maxLength={2000}/>}
      <p className="muted">This decision is final. Confirm only after checking the source.</p>
      {error && <ErrorState message={error.message} onRetry={error.status === 409 ? refresh : undefined}/>}
      <div className={styles.row}>
        <Button disabled={busy} variant="secondary" onClick={close}>Cancel</Button>
        <Button type="submit" busy={busy} variant={status === 'REJECTED' ? 'danger' : 'primary'}>Save decision</Button>
      </div>
    </form>
  </Dialog>;
}
