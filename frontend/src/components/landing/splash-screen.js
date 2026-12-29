'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useAuth } from '@/context/auth-context';
import { BrandSymbol } from '@/components/layout/brand';
import { hasSeenIntro, markIntroSeen } from '@/lib/intro-session';
import { site } from '@/config/site';
import { DataNetwork, Pulse } from './visuals';

const DURATIONS = { landing: 3600, workspace: 2400 };
const useIsomorphicLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;
const copies = {
  landing: {
    aria: 'Skip introduction',
    kicker: 'Clinical coding workspace',
    tagline: site.tagline,
  },
  workspace: {
    aria: 'Skip workspace introduction',
    kicker: 'Workspace ready',
    tagline: 'Loading your role-aware workspace.',
  },
};
const live = new Set();

export function SplashScreen({ scope = 'landing' }) {
  const { user } = useAuth();
  // Start visible so the first visit paints the splash over the page before content appears.
  const [visible, setVisible] = useState(true);
  const decided = useRef(false);
  const button = useRef(null);
  const previousFocus = useRef(null);
  const copy = copies[scope];
  const duration = DURATIONS[scope] ?? DURATIONS.landing;

  useIsomorphicLayoutEffect(() => {
    if (scope === 'landing' && user) { markIntroSeen('landing'); setVisible(false); return; }
    if (scope === 'workspace' && !user) { setVisible(false); return; }
    // Strict Mode re-runs mount effects in development; decide only once per mount.
    if (decided.current) return;
    decided.current = true;
    if (live.has(scope) || hasSeenIntro(scope)) { setVisible(false); return; }
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { markIntroSeen(scope); setVisible(false); return; }
    // Mark at display time so reloading mid-intro cannot replay it in this tab.
    live.add(scope);
    markIntroSeen(scope);
    previousFocus.current = document.activeElement;
    setVisible(true);
  }, [scope, user]);

  useEffect(() => {
    if (!visible || (scope === 'workspace' && !user)) return;
    const skip = button.current;
    skip.focus({ preventScroll: true });
    const finish = () => {
      live.delete(scope);
      setVisible(false);
      if (document.activeElement === skip) {
        const fallback = scope === 'landing' ? document.getElementById('landing-heading') : document.getElementById('content');
        const target = previousFocus.current && previousFocus.current !== document.body
          ? previousFocus.current : fallback;
        target?.focus({ preventScroll: true });
      }
    };
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const reduce = () => { if (motion.matches) finish(); };
    const timer = window.setTimeout(finish, duration);
    motion.addEventListener('change', reduce);
    skip.addEventListener('click', finish);
    return () => {
      window.clearTimeout(timer);
      motion.removeEventListener('change', reduce);
      skip.removeEventListener('click', finish);
    };
  }, [duration, visible, user, scope]);

  if (!visible) return null;
  return <button type="button" ref={button} className="landing-splash" data-scope={scope}
    aria-label={copy.aria} style={{ '--splash-duration': `${duration}ms` }}
    onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); button.current.click(); } }}
    onBlur={() => { live.delete(scope); setVisible(false); }}>
    <span className="splash-skip">Skip intro <kbd>Esc</kbd></span>
    <DataNetwork />
    <span className="splash-content">
      <span className="splash-emblem"><BrandSymbol size={47} /></span>
      <small className="splash-kicker">{copy.kicker}</small>
      <strong>{site.name}</strong>
      <span className="splash-tagline">{copy.tagline}</span>
      <Pulse />
      <span className="splash-loader" aria-hidden="true"><i /><i /><i /></span>
    </span>
    <span className="splash-progress" aria-hidden="true"><i /></span>
  </button>;
}
