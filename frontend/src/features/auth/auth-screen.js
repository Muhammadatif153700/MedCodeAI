'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight, Eye, EyeOff, ShieldCheck, BookOpen } from 'lucide-react';
import { Brand } from '@/components/layout/brand';
import { ThemeSwitch } from '@/components/layout/theme-switch';
import { Button, Input } from '@/components/ui/controls';
import { ErrorState } from '@/components/ui/surfaces';
import { useAuth } from '@/context/auth-context';
import { register } from '@/services/auth';

function WorkflowPanel() {
  return <aside className="auth-panel" aria-label="About MedCodeAI">
    <Brand caption="" />
    <svg aria-hidden="true" className="contours" viewBox="0 0 800 1024" preserveAspectRatio="none">
      {[0,370].map(y => <g key={y} transform={`translate(0 ${y})`}>
        <path d="M-20 150 C180 135 260 280 510 178 S810 245 880 140"/>
        <path d="M-20 305 C220 325 245 175 490 265 S735 310 850 264"/>
      </g>)}
      <path d="M138 388h30m-15-15v30m316 505h30m-15-15v30"/>
      <circle cx="650" cy="355" r="26"/><circle cx="650" cy="355" r="12"/>
    </svg>
    <div className="auth-panel-content">
      <h2>Validate coding before<br /> the claim goes out.</h2>
      <p>AI-assisted coding and pre-claim verification for clinical coding teams, billing specialists and reviewers.</p>
    </div>
    <div className="auth-panel-footer"><ShieldCheck size={16} /> Synthetic data only <BookOpen size={16} /> ICD-10, CPT &amp; HCPCS</div>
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
      <div className="auth-toolbar"><div className="mobile-brand"><Brand caption="" /></div><ThemeSwitch /></div>
      <div className="auth-form-area">
        {user ? <>
          <h1>You’re signed in</h1><p className="muted">Continue to your MedCodeAI workspace.</p>
          <Link href="/dashboard" className="button button-primary">Open workspace <ArrowRight size={17} /></Link>
        </> : state.approvedRequest ? <>
          <h1>Approval pending</h1>
          <p role="status" className="muted">Your account request was received. An administrator must approve it and assign your role before you can sign in.</p>
          <Link href="/login" className="button button-primary">Back to sign in <ArrowRight size={17} /></Link>
        </> : <>
          <h1>{signup ? 'Create an account' : 'Sign in to MedCodeAI'}</h1>
          <p className="muted">{signup ? 'An administrator will review your request and assign your role.' : 'Enter your clinical workspace credentials to continue.'}</p>
          {!signup && notice && !state.error && <p role="status" className="inline-notice">{notice}</p>}
          {state.error && <ErrorState title={stateTitles[state.error.code] || (signup ? 'Registration failed' : 'Sign-in failed')}
            message={state.error.message} />}
          <form onSubmit={submit} className="auth-form">
            {signup && <Input label="Full name" name="name" autoComplete="name" required minLength={2} maxLength={100} error={state.fields?.name} />}
            <Input label="Email" name="email" type="email" autoComplete={signup ? 'email' : 'username'} required maxLength={255} error={state.fields?.email} placeholder="name@example.com" />
            <div className="password-group">
              <Input label="Password" name="password" type={showPassword ? 'text' : 'password'} required
                autoComplete={signup ? 'new-password' : 'current-password'} minLength={signup ? 8 : undefined} maxLength={72}
                placeholder="Enter your password" hint={signup ? 'At least 8 characters.' : undefined} error={state.fields?.password} />
              <button className="icon-button" type="button" aria-label={showPassword ? 'Hide password' : 'Show password'} onClick={() => setShowPassword(!showPassword)}>{showPassword ? <EyeOff size={18}/> : <Eye size={18}/>}</button>
            </div>
            <Button type="submit" busy={state.busy}>{signup ? 'Request access' : 'Login'}</Button>
          </form>
          <p className="separator">or</p>
          <Link className="button button-secondary" href={signup ? '/login' : '/register'}>{signup ? 'Back to sign in' : 'Create an account'}</Link>
          <div className="roles"><strong>Supported Workspace Roles</strong>
            <div>{['Administrator','Billing Specialist','Coder','Reviewer'].map(label => <span key={label}>{label}</span>)}</div>
          </div>
        </>}
      </div>
    </div>
  </main>;
}
