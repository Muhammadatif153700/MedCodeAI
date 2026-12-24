'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight, ClipboardCheck, FileText, LockKeyhole, ScanLine, ShieldCheck } from 'lucide-react';
import { Brand } from '@/components/layout/brand';
import { ThemeSwitch } from '@/components/layout/theme-switch';
import { Button, Input } from '@/components/ui/controls';
import { ErrorState } from '@/components/ui/surfaces';
import { useAuth } from '@/context/auth-context';
import { register } from '@/services/auth';

const workflow = [
  { icon: FileText, title: 'Clinical records', body: 'Attach documentation to an encounter.' },
  { icon: ScanLine, title: 'Coding review', body: 'Review suggestions against source evidence.' },
  { icon: ClipboardCheck, title: 'Claim validation', body: 'Check rules and resolve findings before billing.' },
];

function WorkflowPanel() {
  return <aside className="auth-panel" aria-label="About MedCodeAI">
    <Brand />
    <div className="auth-panel-content">
      <p className="eyebrow"><span /> MEDICAL CODING WORKSPACE</p>
      <h2>From clinical notes<br />to reviewed claims.</h2>
      <p className="auth-intro">One workspace for documentation, evidence-based coding and billing review.</p>
      <ol className="workflow-list">
        {workflow.map(({ icon: Icon, title, body }, index) => <li key={title}>
          <span className="workflow-icon"><Icon size={19} aria-hidden="true" /></span>
          <div><strong>{title}</strong><p>{body}</p></div>
          <small>0{index + 1}</small>
        </li>)}
      </ol>
    </div>
    <div className="auth-panel-footer"><ShieldCheck size={17} aria-hidden="true" /> Synthetic data only <span>MEDCODEAI</span></div>
  </aside>;
}

const stateTitles = {
  ACCOUNT_PENDING_APPROVAL: 'Approval required', ACCOUNT_DISABLED: 'Account disabled',
  ACCOUNT_REJECTED: 'Registration rejected', ROLE_NOT_ASSIGNED: 'Role not assigned',
};

export function AuthScreen({ mode }) {
  const signup = mode === 'register';
  const router = useRouter();
  const { login, notice, user } = useAuth();
  const [state, setState] = useState({});
  const [showPassword, setShowPassword] = useState(false);

  async function submit(event) {
    event.preventDefault();
    if (state.busy) return;
    const input = Object.fromEntries(new FormData(event.currentTarget));
    input.email = input.email.trim();
    if (new TextEncoder().encode(input.password).length > 72) {
      setState({ fields: { password: 'Use at most 72 UTF-8 bytes.' } });
      return;
    }
    setState({ busy: true });
    try {
      if (signup) {
        await register({ ...input, name: input.name.trim() });
        setState({ approvedRequest: true });
      } else {
        await login(input);
        router.replace('/dashboard');
      }
    } catch (error) {
      const fields = Object.fromEntries(Array.isArray(error.details)
        ? error.details.filter(item => item?.field && item?.message).map(item => [item.field, item.message]) : []);
      setState({ error, fields });
    }
  }

  return <main className="auth-layout">
    <WorkflowPanel />
    <div className="auth-side">
      <div className="auth-toolbar"><div className="mobile-brand"><Brand /></div><ThemeSwitch /></div>
      <div className="auth-form-area">
        <span className="icon-tile auth-tile">{state.approvedRequest ? <ShieldCheck size={23} aria-hidden="true" /> : <LockKeyhole size={23} aria-hidden="true" />}</span>
        <p className="eyebrow">STAFF ACCESS</p>
        {user ? <>
          <h1>You’re signed in</h1><p className="muted">Continue to your MedCodeAI workspace.</p>
          <Link href="/dashboard" className="button button-primary">Open workspace <ArrowRight size={17} /></Link>
        </> : state.approvedRequest ? <>
          <h1>Approval pending</h1>
          <p role="status" className="muted">Your account request was received. An administrator must approve it and assign your role before you can sign in.</p>
          <Link href="/login" className="button button-primary">Back to sign in <ArrowRight size={17} /></Link>
        </> : <>
          <h1>{signup ? 'Request an account' : 'Welcome back'}</h1>
          <p className="muted">{signup ? 'Request staff access to the MedCodeAI workspace.' : 'Sign in to your MedCodeAI workspace.'}</p>
          {!signup && notice && !state.error && <p role="status" className="inline-notice">{notice}</p>}
          {state.error && <ErrorState title={stateTitles[state.error.code] || (signup ? 'Registration failed' : 'Sign-in failed')}
            message={state.error.message} />}
          <form onSubmit={submit} className="auth-form">
            {signup && <Input label="Full name" name="name" autoComplete="name" required minLength={2} maxLength={100} error={state.fields?.name} />}
            <Input label="Email address" name="email" type="email" autoComplete={signup ? 'email' : 'username'} required maxLength={255} error={state.fields?.email} placeholder="name@example.com" />
            <div className="password-group">
              <Input label="Password" name="password" type={showPassword ? 'text' : 'password'} required
                autoComplete={signup ? 'new-password' : 'current-password'} minLength={signup ? 8 : undefined} maxLength={72}
                hint={signup ? 'At least 8 characters.' : undefined} error={state.fields?.password} />
              <button type="button" onClick={() => setShowPassword(!showPassword)}>{showPassword ? 'Hide' : 'Show'}<span className="sr-only"> password</span></button>
            </div>
            <Button type="submit" busy={state.busy} className="auth-submit">{signup ? 'Request access' : 'Sign in'} <ArrowRight size={17} aria-hidden="true" /></Button>
          </form>
          <p className="auth-switch">{signup ? 'Already approved?' : 'New to MedCodeAI?'}{' '}
            <Link href={signup ? '/login' : '/register'}>{signup ? 'Sign in' : 'Request an account'}</Link></p>
        </>}
      </div>
      <footer className="auth-footer"><ShieldCheck size={16} aria-hidden="true" /> Staff access · Synthetic development only</footer>
    </div>
  </main>;
}
