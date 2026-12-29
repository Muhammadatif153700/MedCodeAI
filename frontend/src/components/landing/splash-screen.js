'use client';

import { useEffect, useRef, useState } from 'react';
import { useAuth } from '@/context/auth-context';
import { BrandSymbol } from '@/components/layout/brand';
import { hasSeenIntro, markIntroSeen } from '@/lib/intro-session';
import { site } from '@/config/site';
import { DataNetwork, Pulse } from './visuals';

export function SplashScreen() {
  const { user } = useAuth();
  const [visible, setVisible] = useState(false);
  const button = useRef(null);
  const previousFocus = useRef(null);

  useEffect(() => {
    if (user) { markIntroSeen(); return; }
    if (hasSeenIntro()) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { markIntroSeen(); return; }
    const begin = window.setTimeout(() => {
      if (document.activeElement !== document.body) return;
      markIntroSeen();
      previousFocus.current = document.activeElement;
      setVisible(true);
    }, 0);
    return () => window.clearTimeout(begin);
  }, [user]);

  useEffect(() => {
    if (!visible || user) return;
    const skip = button.current;
    skip.focus({ preventScroll: true });
    const finish = () => {
      setVisible(false);
      if (document.activeElement === skip) {
        const target = previousFocus.current === document.body
          ? document.getElementById('landing-heading') : previousFocus.current;
        target?.focus({ preventScroll: true });
      }
    };
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const reduce = () => { if (motion.matches) finish(); };
    const timer = window.setTimeout(finish, 2175);
    motion.addEventListener('change', reduce);
    skip.addEventListener('click', finish);
    return () => {
      window.clearTimeout(timer);
      motion.removeEventListener('change', reduce);
      skip.removeEventListener('click', finish);
    };
  }, [visible, user]);

  if (!visible || user) return null;
  return <button type="button" ref={button} className="landing-splash" aria-label="Skip introduction"
    onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); button.current.click(); } }}
    onBlur={() => setVisible(false)}>
    <span className="splash-skip">Skip intro <kbd>Esc</kbd></span>
    <DataNetwork />
    <span className="splash-content">
      <span className="splash-emblem"><BrandSymbol size={47} /></span>
      <strong>{site.name}</strong>
      <span className="splash-tagline">{site.tagline}</span>
      <Pulse />
      <span className="splash-loader" aria-hidden="true"><i /><i /><i /></span>
    </span>
  </button>;
}
