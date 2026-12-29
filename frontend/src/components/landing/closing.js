import { ArrowUp, ArrowUpRight, GitFork, GraduationCap, Headphones, Plus } from 'lucide-react';
import Link from 'next/link';
import { Brand } from '@/components/layout/brand';
import { sections, site } from '@/config/site';
import { team } from '@/config/team';
import { SectionHeading } from './features';
import { AuthActions } from './navbar';
import { SocialLinks } from './team';
import { DataNetwork, Pulse } from './visuals';

export function Contact() {
  const contacts = team.filter(member => member.linkedin || member.email);
  return <section id="contact" className="landing-section landing-band" aria-labelledby="contact-heading">
    <div className="landing-container contact-layout">
      <div>
        <SectionHeading eyebrow="09 / Contact" title="Contact Us" id="contact-heading">
          For questions about the academic project, use the public repository or an approved team contact. Please omit patient information and clinical documents.
        </SectionHeading>
        <a className="landing-button landing-button-primary" href={site.repository}>Visit the repository <ArrowUpRight size={16} aria-hidden="true" /></a>
      </div>
      <div className="contact-card">
        <span className="feature-icon"><Headphones size={24} aria-hidden="true" /></span>
        <h3>Project contacts</h3>
        <p><GraduationCap size={18} aria-hidden="true" /> {site.academic.Institution}<br />{site.academic.Department} · {site.academic['Academic session']}</p>
        <SocialLinks github={site.repository} linkedin={site.linkedin} email={site.email} label="MedCodeAI" />
        {contacts.map(({ name, linkedin, email }) => <div key={name}><strong>{name}</strong><SocialLinks linkedin={linkedin} email={email} label={name} /></div>)}
      </div>
    </div>
  </section>;
}

const questions = [
  ['What is MedCodeAI?', 'An academic workspace for reviewing clinical documentation, assigning medical codes and validating simulated insurance claims.'],
  ['How does AI-assisted medical coding work?', 'The application extracts structured findings from a PDF with selectable text or a TXT note and returns code suggestions with evidence for review.'],
  ['Which medical coding standards are supported?', 'The workspace supports ICD-10-CM diagnoses, CPT procedures, HCPCS codes and modifiers using its reference libraries.'],
  ['Can AI-generated suggestions be reviewed manually?', 'Yes. Authorized reviewers can accept, edit or reject suggestions and decide whether proposed modifiers are supported.'],
  ['How does claim validation work?', 'The API applies deterministic payer and claim-edit rules to reviewed codes and records the outcome for billing review.'],
  ['How is denial risk calculated?', 'A trained classifier uses structured claim indicators to estimate advisory risk. Deterministic risk findings are shown separately. The model is not clinically validated.'],
  ['Is reimbursement guaranteed?', 'No. Estimates depend on matched reference rates, and a missing rate leaves that service unpriced. No estimate guarantees coverage or payment.'],
  ['Who can access the application?', 'The website and these previews are public. Operational data requires an approved account and the appropriate assigned role.'],
  ['Is MedCodeAI a real insurance processing platform?', 'No. It is an academic demonstration. Payer decisions, follow-up and payments run through a simulator.'],
  ['How do I create an account?', 'Choose Get Started, submit the registration form, and wait for an administrator to approve the request and assign a role.'],
];

export function FAQ() {
  return <section id="faq" className="landing-section landing-container faq-layout" aria-labelledby="faq-heading">
    <SectionHeading eyebrow="10 / FAQ" title="Frequently Asked Questions" id="faq-heading">
      A quick guide to what the demo supports and where human judgment is required.
    </SectionHeading>
    <div className="faq-list">{questions.map(([question, answer]) => <details key={question}>
      <summary><span>{question}</span><Plus size={18} aria-hidden="true" /></summary>
      <p>{answer}</p>
    </details>)}</div>
  </section>;
}

export function FinalCTA() {
  return <section className="landing-cta landing-night" aria-labelledby="final-cta-heading">
    <DataNetwork /><Pulse />
    <div className="landing-container">
      <p className="landing-eyebrow">Explore the workspace</p>
      <h2 id="final-cta-heading">Experience Intelligent Medical Coding.</h2>
      <p>Explore a connected workflow for clinical documentation, medical coding and claim validation.</p>
      <div className="final-actions">
        <AuthActions primary="Create an Account" secondary="Login" primaryFirst />
        <a href={site.repository} className="landing-button landing-button-quiet"><GitFork size={16} aria-hidden="true" /> Explore Project</a>
      </div>
    </div>
  </section>;
}

export function Footer() {
  return <footer className="landing-footer landing-night">
    <div className="landing-container">
      <div className="footer-grid">
        <div><a href="#home" className="landing-brand" aria-label="MedCodeAI home"><Brand caption="" /></a><p>{site.description}</p></div>
        <nav aria-label="Footer quick links"><h2>Quick Links</h2>{sections.map(([id, title]) => <a key={id} href={`#${id}`}>{title}</a>)}</nav>
        <nav aria-label="Application links"><h2>Application</h2><Link href="/login">Login</Link><Link href="/register">Register</Link></nav>
        <nav aria-label="Project resources"><h2>Resources</h2><a href={site.repository}>GitHub Repository</a>
          <a href={site.documentation}>Project Documentation</a><a href="#faq">Frequently Asked Questions</a></nav>
        <div><h2>Institution</h2><p>Air University Islamabad</p>
          <SocialLinks github={site.repository} linkedin={site.linkedin} email={site.email} label="MedCodeAI" /></div>
      </div>
      <div className="footer-disclaimer">{site.disclaimer}</div>
      <div className="footer-bottom"><small>© 2026 MedCodeAI. Academic Project.</small>
        <a href="#home" className="landing-text-link"><ArrowUp size={16} aria-hidden="true" />Back to top</a></div>
    </div>
  </footer>;
}
