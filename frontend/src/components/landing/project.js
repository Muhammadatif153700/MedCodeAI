import { ArrowRight, BookOpen, Braces, Check, ClipboardCheck, FileText, GraduationCap, ShieldCheck } from 'lucide-react';
import { site } from '@/config/site';
import { SectionHeading } from './features';

export function Overview() {
  return <section id="overview" className="landing-section landing-container overview-section" aria-labelledby="overview-heading">
    <div>
      <SectionHeading eyebrow="01 / Overview" title="Smarter Workflows for Medical Coding" id="overview-heading">
        Reviewing documentation by hand is time-consuming. An incorrect diagnosis or procedure code, an inconsistent payer policy, or a missing rate can send a claim back for review or leave reimbursement uncertain.
      </SectionHeading>
      <p className="overview-body">MedCodeAI connects the source note to suggested codes and the reviewer’s decision. Deterministic rules check claim evidence, while advisory models help highlight potential issues before a claim enters the simulated billing workflow.</p>
      <a className="landing-text-link" href="#workflow">See how it works <ArrowRight size={16} aria-hidden="true" /></a>
    </div>
    <div className="overview-figure" aria-label="Three layers of the workflow">
      {[
        [FileText, 'Source documentation', 'Start with what was actually documented.'],
        [Braces, 'Structured evidence', 'Connect suggestions and rules to the same encounter.'],
        [ClipboardCheck, 'Accountable decisions', 'Keep human review and claim history visible.'],
      ].map(([Icon, label, note], index) => <div key={label} className="overview-node">
        <span className="feature-icon"><Icon size={24} aria-hidden="true" /></span>
        <span><strong>{label}</strong><small>{note}</small></span>
        <span className="overview-index" aria-hidden="true">0{index + 1}</span>
      </div>)}
    </div>
  </section>;
}

export function About() {
  return <section id="about" className="landing-section landing-band" aria-labelledby="about-heading">
    <div className="landing-container about-grid">
      <div>
        <SectionHeading eyebrow="07 / Academic project" title="About MedCodeAI" id="about-heading">
          We built MedCodeAI to explore how a software system can make medical coding and claim validation easier to understand, verify and audit.
        </SectionHeading>
        <p>Our objective is to connect clinical documentation, shared code references and payer rules without giving up human oversight. A model can organize information and suggest codes; a reviewer still checks the source and takes responsibility for the decision.</p>
        <p>Future work could expand reference coverage, improve explanations and test the workflow with larger synthetic datasets before considering any clinical use.</p>
        <aside className="academic-note"><ShieldCheck size={22} aria-hidden="true" /><p>{site.disclaimer}</p></aside>
      </div>
      <div className="academic-card">
        <div className="academic-heading"><span className="feature-icon"><GraduationCap size={26} aria-hidden="true" /></span>
          <div><h3>Project at a glance</h3><p><BookOpen size={14} aria-hidden="true" /> Air University Islamabad</p></div>
        </div>
        <dl>{Object.entries(site.academic).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      </div>
    </div>
  </section>;
}

export function ResponsibilityList({ items }) {
  return <ul className="responsibility-list">{items.map(item => <li key={item}><Check size={15} aria-hidden="true" />{item}</li>)}</ul>;
}
