'use client';

import Link from 'next/link';
import { ArrowRight, Menu, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useAuth } from '@/context/auth-context';
import { Brand } from '@/components/layout/brand';
import { ThemeSwitch } from '@/components/layout/theme-switch';
import { sections } from '@/config/site';

export function AuthActions({ primary = 'Get Started', secondary = 'Sign In', primaryFirst = false, onNavigate }) {
  const { user } = useAuth();
  const login = !user && <Link href="/login" className="landing-button landing-button-quiet" onClick={onNavigate}>{secondary}</Link>;
  return <div className="landing-auth-actions">
    {!primaryFirst && login}
    <Link href={user ? '/dashboard' : '/register'} className="landing-button landing-button-primary" onClick={onNavigate}>
      {user ? 'Open Dashboard' : primary}<ArrowRight size={16} aria-hidden="true" />
    </Link>
    {primaryFirst && login}
  </div>;
}

export function LandingNavbar() {
  const [active, setActive] = useState('home');
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);
  const toggle = useRef(null);

  useEffect(() => {
    const landing = document.getElementById('home');
    const targets = sections.map(([id]) => document.getElementById(id)).filter(Boolean);
    let frame = 0;
    let linkFrame = 0;
    function measure() {
      frame = 0;
      const current = targets.findLast(section => section.getBoundingClientRect().top <= 155);
      setActive(current?.id ?? 'home');
      setScrolled(window.scrollY > 24);
    }
    function schedule() { if (!frame) frame = requestAnimationFrame(measure); }
    function followSection(event) {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      const anchor = event.target.closest('a[href^="#"]');
      if (!anchor) return;
      const target = document.getElementById(anchor.hash.slice(1));
      if (!target || !landing.contains(target)) return;
      event.preventDefault();
      if (location.hash !== anchor.hash) history.pushState(null, '', anchor.hash);
      cancelAnimationFrame(linkFrame);
      linkFrame = requestAnimationFrame(() => {
        // End any preceding smooth scroll before starting a new one.
        window.scrollTo({ top: window.scrollY, behavior: 'instant' });
        if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
        target.focus({ preventScroll: true });
        const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        target.scrollIntoView({ block: 'start', behavior: reduced ? 'instant' : 'smooth' });
      });
    }
    schedule();
    landing.addEventListener('click', followSection);
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    window.addEventListener('hashchange', schedule);
    return () => {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(linkFrame);
      landing.removeEventListener('click', followSection);
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('hashchange', schedule);
    };
  }, []);

  const close = () => setOpen(false);
  return <header className="landing-nav-wrap" data-scrolled={scrolled} onKeyDown={event => {
    if (event.key === 'Escape' && open) { close(); toggle.current.focus(); }
  }}>
    <div className="landing-nav">
      <a href="#home" className="landing-brand" onClick={close} aria-label="MedCodeAI home"><Brand caption="" /></a>
      <button type="button" ref={toggle} className="landing-menu-toggle" aria-controls="landing-menu" aria-expanded={open}
        aria-label={open ? 'Close menu' : 'Open menu'} onClick={() => setOpen(value => !value)}>
        {open ? <X size={22} /> : <Menu size={22} />}
      </button>
      <nav aria-label="Main navigation" id="landing-menu" className="landing-menu" data-open={open}>
        <div className="landing-nav-links">
          {sections.map(([id, title]) => <a key={id} href={`#${id}`} onClick={close}
            aria-current={active === id ? 'location' : undefined}>{title}</a>)}
        </div>
        <div className="landing-nav-actions">
          <ThemeSwitch />
          <AuthActions secondary="Login" onNavigate={close} />
        </div>
      </nav>
    </div>
  </header>;
}
