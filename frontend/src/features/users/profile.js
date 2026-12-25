'use client';

import { useAuth } from '@/context/auth-context';
import { useToast } from '@/context/toast-context';
import { useApiQuery } from '@/hooks/use-api-query';
import { roleLabels } from '@/lib/navigation';
import { PageHeader } from '@/components/layout/workbench';
import { Button, Input } from '@/components/ui/controls';
import { Card } from '@/components/ui/surfaces';
import { dateTime, FetchState, readable, useAction } from '@/features/records/shared';
import { Facts, Failure, formValues } from '@/features/entities/directory';
import s from '@/features/entities/directory.module.css';

export function Profile() {
  const profile = useApiQuery('/profile');
  const user = profile.data?.user;
  const { api,logout } = useAuth();
  const notify = useToast();
  const identity = useAction();
  const password = useAction();
  const busy = identity.busy || password.busy;
  function update(event) {
    event.preventDefault();
    const body = formValues(event.currentTarget);
    identity.run(async () => {
      if (body.name.length < 2) throw Error('Enter at least two characters for your name.');
      await api('/profile',{ method:'PATCH',body });
      notify('Profile updated.','success');
      profile.reload();
    });
  }
  function change(event) {
    event.preventDefault();
    const { currentPassword,newPassword,confirmation } = Object.fromEntries(new FormData(event.currentTarget));
    password.run(async () => {
      if (newPassword !== confirmation) throw Error('The new passwords do not match.');
      if ([currentPassword,newPassword].some(value => new TextEncoder().encode(value).length > 72)) {
        throw Error('Passwords cannot exceed 72 UTF-8 bytes.');
      }
      await api('/profile/password',{ method:'PATCH',body:{ currentPassword,newPassword } });
      logout('Password changed. Sign in with your new password.');
    });
  }
  return <>
    <PageHeader title="Profile" description="Manage your sign-in details and account security."/>
    <div className={s.stack}>
      <FetchState query={profile}/>
      {user && <Card className={s.form}>
        <h2>{user.name}</h2>
        <Facts values={{ Role:roleLabels[user.role], Approval:readable(user.accountStatus), Registered:dateTime(user.createdAt) }}/>
        <form onSubmit={update} className={s.form}>
          <fieldset className={s.filters} disabled={busy}>
            <Input label="Name" name="name" autoComplete="name" defaultValue={user.name} minLength={2} maxLength={100} required/>
            <Input label="Email" name="email" type="email" autoComplete="email" defaultValue={user.email} maxLength={255} required/>
          </fieldset>
          <Failure error={identity.error}/>
          <div><Button type="submit" busy={identity.busy} disabled={busy}>Save profile</Button></div>
        </form>
      </Card>}
      <Card className={s.form}>
        <h2>Change password</h2>
        <p className={s.notice}>Use at least 8 characters and at most 72 UTF-8 bytes. Saving signs you out of all sessions.</p>
        <form className={s.form} onSubmit={change}>
          <fieldset className={s.filters} disabled={busy || !user}>
            <Input type="password" label="Current password" name="currentPassword" autoComplete="current-password" required/>
            <Input type="password" label="New password" name="newPassword" autoComplete="new-password" minLength={8} required/>
            <Input type="password" label="Confirm new password" name="confirmation" autoComplete="new-password" minLength={8} required/>
          </fieldset>
          <Failure error={password.error}/>
          <div><Button type="submit" busy={password.busy} disabled={busy || !user}>Change password</Button></div>
        </form>
      </Card>
    </div>
  </>;
}
