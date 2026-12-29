import {
  BrainCircuit, Calculator, ChartNoAxesCombined, ClipboardCheck, FileText, Layers3, LockKeyhole,
  MessageSquareText, ScanLine, ShieldCheck, SquareCode, Workflow,
} from 'lucide-react';

export const features = [
  ['Medical Record Management', 'Upload PDF and TXT records and tie them to the correct encounter.', FileText],
  ['AI Clinical Extraction', 'Pull documented findings, symptoms and performed services into structured fields.', ScanLine],
  ['Intelligent Medical Coding', 'Get suggested ICD-10-CM, CPT and HCPCS codes, modifiers and supporting excerpts.', SquareCode],
  ['Human Review', 'Accept, edit or reject code suggestions and review proposed modifiers.', ClipboardCheck],
  ['Claim Validation', 'Apply deterministic payer policies and claim edits to reviewed codes.', ShieldCheck],
  ['Denial Risk Prediction', 'See advisory machine-learning risk alongside deterministic findings.', BrainCircuit],
  ['Reimbursement Estimation', 'Calculate reference-based estimates and flag services without matched rates.', Calculator],
  ['Claim Management', 'Prepare, submit to a simulated payer, correct and track claims.', Workflow],
  ['Reports and Analytics', 'See role-specific dashboard summaries and export review evidence as PDFs.', ChartNoAxesCombined],
  ['AI Medical Chatbot', 'Ask coding and billing questions grounded in the application’s reference library.', MessageSquareText],
  ['Role-Based Security', 'JWT authentication, role-based permissions and auditable actions.', LockKeyhole],
  ['Payer and Reference Management', 'Manage plans, policies, medical codes, claim edits and rate references.', Layers3],
];

export function SectionHeading({ eyebrow, title, children, id }) {
  return <div className="landing-section-heading">
    <p className="landing-eyebrow">{eyebrow}</p>
    <h2 id={id}>{title}</h2>
    {children && <p className="landing-lede">{children}</p>}
  </div>;
}

export function Features() {
  return <section id="features" className="landing-section landing-container" aria-labelledby="features-heading">
    <SectionHeading eyebrow="02 / Capabilities" title="A complete coding and claims workspace." id="features-heading">
      Find the document, the evidence, the reviewer’s decision and the next billing step in one workflow.
    </SectionHeading>
    <div className="feature-grid">
      {features.map(([title, description, Icon], index) => (
        <article className="feature-card" key={title} data-feature={index === 2 ? 'coding' : index === 4 ? 'validation' : undefined}>
          <span className="feature-icon"><Icon size={23} aria-hidden="true" /></span>
          <span className="feature-number" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
          <h3>{title}</h3>
          <p>{description}</p>
          {index === 2 && <div className="feature-codes"><span>ICD-10-CM</span><span>CPT</span><span>HCPCS</span></div>}
        </article>
      ))}
    </div>
  </section>;
}
