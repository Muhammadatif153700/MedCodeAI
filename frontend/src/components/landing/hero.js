import Image from 'next/image';
import { Activity, ArrowDown, Braces, CircleCheck, FileText, ShieldCheck } from 'lucide-react';
import { AuthActions } from './navbar';
import { DataNetwork, Pulse } from './visuals';

export function Hero() {
  return <section className="landing-hero landing-night" aria-labelledby="landing-heading">
    <div className="landing-grid-pattern" aria-hidden="true" />
    <div className="landing-container hero-grid">
      <div className="hero-copy">
        <p className="hero-kicker"><Activity size={15} aria-hidden="true" /> Clinical coding intelligence</p>
        <h1 id="landing-heading" tabIndex={-1}>Medical Coding,<br />Powered by <span>Intelligence.</span></h1>
        <p className="hero-description">Transform clinical documentation into structured medical codes, validate insurance claims, identify potential denial risks and simplify billing workflows through AI-assisted clinical intelligence.</p>
        <AuthActions primaryFirst />
        <a href="#features" className="hero-explore"><ArrowDown size={16} aria-hidden="true" /> Explore features</a>
      </div>
      <div className="hero-stage">
        <DataNetwork />
        <div className="hero-monitor">
          <div className="monitor-header">
            <span><Activity size={15} aria-hidden="true" /> MedCodeAI workspace</span>
            <small><span className="status-dot" /> Synthetic demo</small>
          </div>
          <Image src="/images/showcase/dashboard-phase15.webp" width={1120} height={384}
            alt="MedCodeAI dashboard showing encounter, coding review, and denial-risk summaries for synthetic demo records"
            sizes="(max-width: 900px) 90vw, 600px" preload />
        </div>
        <div className="hero-evidence">
          <div><FileText aria-hidden="true" /><span><small>Source record</small><strong>Synthetic visit note</strong></span></div>
          <div><Braces aria-hidden="true" /><span><small>Coding suggestions</small><strong>M17.11 · 73562</strong></span></div>
          <div><CircleCheck aria-hidden="true" /><span><small>Validation example</small><strong>Review documented</strong></span></div>
        </div>
        <Pulse />
      </div>
    </div>
    <div className="landing-container hero-caption">
      <span><ShieldCheck size={16} aria-hidden="true" /> AI-assisted. Human-reviewed.</span>
      <span>Air University Islamabad <i /> Fall 2026 academic project</span>
    </div>
  </section>;
}
