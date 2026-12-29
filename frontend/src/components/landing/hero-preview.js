'use client';

import { useEffect, useState } from 'react';
import { Braces, CircleCheck, FileText, ShieldCheck } from 'lucide-react';

const phases = [
  { label: 'Reading source documentation', percent: 28 },
  { label: 'Drafting coding suggestions', percent: 55 },
  { label: 'Running pre-claim checks', percent: 82 },
  { label: 'Ready for human review', percent: 100 },
];
const checks = ['Code compatibility', 'Modifier rules', 'Unit limits', 'Documentation'];

export function HeroPreview() {
  const [phase, setPhase] = useState(0);

  useEffect(() => {
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let timer;
    function start() {
      window.clearInterval(timer);
      if (motion.matches) { setPhase(3); return; }
      setPhase(0);
      timer = window.setInterval(() => setPhase(current => (current + 1) % phases.length), 2100);
    }
    start();
    motion.addEventListener('change', start);
    return () => {
      window.clearInterval(timer);
      motion.removeEventListener('change', start);
    };
  }, []);

  const current = phases[phase];
  return <div className="hero-stage-ui" data-phase={phase} role="img"
    aria-label="Animated preview of MedCodeAI reading a synthetic visit note, drafting coding suggestions, and running pre-claim checks before human review.">
    <div className="stage-grid" aria-hidden="true">
      <section className="stage-card stage-source">
        <header><FileText size={13} /> Source documentation <em>01</em></header>
        <div className="stage-note">
          <i /><i /><i /><i /><i />
          <span className="stage-scan" />
        </div>
        <div className="stage-tags"><span>Record on file</span><span>Review complete</span></div>
      </section>
      <div className="stage-flow"><i /><i /><i /><i /></div>
      <div className="stage-results">
        <section className="stage-card">
          <header><Braces size={13} /> Coding suggestions <em>02</em></header>
          <div className="stage-codes">
            <code>M17.11</code><code>73562</code>
            <small>ICD-10</small><small>CPT</small>
          </div>
        </section>
        <section className="stage-card">
          <header><ShieldCheck size={13} /> Pre-claim checks <em>03</em></header>
          <ul className="stage-checks">
            {checks.map(item => <li key={item}><CircleCheck size={12} /> {item} <b>checked</b></li>)}
          </ul>
        </section>
      </div>
    </div>
    <footer className="stage-footer" aria-hidden="true">
      <span className="stage-dots"><i /><i /><i /></span>
      <strong>{current.label}</strong>
      <span className="stage-meter"><i style={{ width: `${current.percent}%` }} /></span>
      <b>{current.percent}%</b>
    </footer>
  </div>;
}
