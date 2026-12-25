'use client';

import { useState } from 'react';
import { PageHeader } from '@/components/layout/workbench';
import { Button, Input, Select } from '@/components/ui/controls';
import { Card, StatusBadge } from '@/components/ui/surfaces';
import { ConfirmDialog } from '@/components/ui/dialog';
import { useAuth } from '@/context/auth-context';
import { useToast } from '@/context/toast-context';
import { useApiQuery } from '@/hooks/use-api-query';
import { roleLabels } from '@/lib/navigation';
import { dateTime, FetchState, readable, useAction } from '@/features/records/shared';
import { Back, Directory, Facts, Failure } from '@/features/entities/directory';
import s from '@/features/entities/directory.module.css';

function AccountBadge({ account }) {
  return <StatusBadge tone={({ PENDING:'warning',APPROVED:'success',REJECTED:'danger' })[account.accountStatus]}>
    {readable(account.accountStatus)}
  </StatusBadge>;
}

export function Users() {
  const [id,setId] = useState(null);
  const [pending,setPending] = useState(false);
  const roles = useApiQuery('/roles');
  const detail = useApiQuery(id ? `/users/${id}` : null);
  const options = roles.data?.filter(role => Object.hasOwn(roleLabels,role.name))
    .map(role => <option key={role.id} value={role.name}>{roleLabels[role.name]}</option>);
  if (!id) return <Directory key={String(pending)} pending={pending} title="User administration"
    description="Review registration requests and manage staff access."
    path={pending ? '/users/pending' : '/users'} open={setId}
    create={{ label:pending ? 'All accounts' : 'Pending requests', onClick:() => setPending(!pending) }}
    filters={<>
      <Input label="Name or email" name="search" type="search" maxLength={120}/>
      <Select label="Business role" name="role"><option value="">All roles</option>{options}</Select>
      {!pending && <Select label="Approval" name="accountStatus"><option value="">All accounts</option>
        {['PENDING','APPROVED','REJECTED'].map(status => <option key={status} value={status}>{readable(status)}</option>)}</Select>}
      <Select label="Access" name="isActive"><option value="">All</option><option value="true">Active</option><option value="false">Disabled</option></Select>
      {roles.error && <FetchState query={roles}/>}
    </>}
    columns={[
      {key:'id',label:'ID'},{key:'name',label:'Name'},{key:'email',label:'Email'},
      {key:'role',label:'Role',render:r => roleLabels[r.role] || 'Unassigned'},
      {key:'accountStatus',label:'Approval',render:r => <AccountBadge account={r}/>},
      {key:'isActive',label:'Access',render:r => r.isActive ? 'Active' : 'Disabled'},
    ]}/>;
  return <>
    <PageHeader title={`Account #${id}`}><Back onClick={() => setId(null)}>User administration</Back></PageHeader>
    <div className={s.stack}>
      <FetchState query={detail}/><FetchState query={roles}/>
      {detail.data && <Account account={detail.data.user} options={options} reload={detail.reload}/>}
    </div>
  </>;
}

function Account({ account, options, reload }) {
  const { api,user } = useAuth();
  const notify = useToast();
  const { busy,error,run } = useAction();
  const [role,setRole] = useState(account.role || '');
  const [action,setAction] = useState(null);
  const self = user.id === account.id;
  const pending = account.accountStatus === 'PENDING';
  const approved = account.accountStatus === 'APPROVED';
  // Only active approved administrators can use this route. The last one is
  // necessarily the signed-in user; the server also checks concurrent changes.
  const protectedAdmin = self;
  function confirm() {
    run(async () => {
      try {
        await api(`/users/${account.id}/${action.path}`,{ method:'PATCH',body:action.body });
        notify('Account updated.','success');
        reload();
      } finally { setAction(null); }
    });
  }
  return <Card className={s.form}>
    <div className={s.heading}><h2>{account.name}</h2><AccountBadge account={account}/></div>
    <Facts values={{ Email:account.email, Role:roleLabels[account.role] || 'Unassigned',
      Access:account.isActive ? 'Active' : 'Disabled', Registered:dateTime(account.createdAt) }}/>
    {protectedAdmin && <p className={s.notice}>You cannot demote or disable yourself or the last active administrator.</p>}
    {!pending && !approved && <p>Rejected registrations cannot be approved again.</p>}
    {(pending || approved) && !protectedAdmin && <>
      <Select label="Assign role" value={role} onChange={e => setRole(e.target.value)}>
        <option value="">Choose a business role</option>{options}
      </Select>
      <div className={s.row}>
        <Button disabled={!role || role === account.role || busy} onClick={() => setAction({
          path:pending ? 'approve':'role', body:{ role }, label:`${pending ? 'Approve as' : 'Change role to'} ${roleLabels[role]}`,
        })}>{pending ? 'Approve' : 'Change role'}</Button>
        {pending && <Button variant="danger" disabled={busy} onClick={() => setAction({ path:'reject',label:'Reject registration',danger:true })}>Reject</Button>}
      </div>
    </>}
    {!protectedAdmin && <div><Button variant={account.isActive ? 'danger':'secondary'} disabled={busy}
      onClick={() => setAction({ path:'status',body:{ isActive:!account.isActive },danger:account.isActive,
        label:account.isActive ? 'Disable account':'Activate account' })}>{account.isActive ? 'Disable account':'Activate account'}</Button></div>}
    <p className="muted">Activation alone does not grant approval. Changing roles or access ends existing sessions.</p>
    <Button variant="secondary" disabled={busy} onClick={reload}>Refresh account</Button>
    <Failure error={error}/>
    <ConfirmDialog open={!!action} title={`${action?.label}?`} description={`${account.name} · ${account.email}${action?.path === 'reject' ? '. Rejection is permanent.' : ''}`}
      onClose={() => setAction(null)} onConfirm={confirm} destructive={action?.danger} busy={busy}/>
  </Card>;
}
