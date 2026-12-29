'use client';

import Image from 'next/image';
import {
  ArrowUpRight, BrainCircuit, Calculator, ChartNoAxesCombined, ClipboardCheck, FileText,
  MessageSquareText, ScanLine, ShieldCheck, SquareCode, Workflow,
} from 'lucide-react';
import { LandingTabs } from './landing-tabs';
import { SectionHeading } from './features';

const gallery = [
  ['Dashboard', 'See encounter activity, outstanding reviews and risk in a role-specific workspace.', 'dashboard-phase15', 1120, 384, ChartNoAxesCombined],
  ['Upload', 'Attach a PDF or UTF-8 TXT document to a synthetic encounter.', 'upload', 819, 804, FileText],
  ['AI Analysis', 'Read structured findings and proposed codes alongside the source evidence.', 'analysis', 591, 900, ScanLine],
  ['Human Review', 'Check the rationale and accept, correct, or reject codes and modifiers.', 'review', 632, 900, ClipboardCheck],
  ['Validation', 'Review rule outcomes and the evidence used to evaluate a claim.', 'validation', 519, 900, ShieldCheck],
  ['Denial Risk', 'Compare advisory model output with rule-based risks.', 'risk', 369, 700, BrainCircuit],
  ['Claims', 'Track the status and follow-up history of a simulated claim.', 'claims', 1120, 487, Workflow],
  ['PDF Reports', 'Review the saved report and export a PDF for the synthetic encounter.', 'report', 782, 818, FileText],
  ['AI Chatbot', 'Get reference-grounded coding help without sharing patient information.', 'chat', 1120, 467, MessageSquareText],
].map(([title, description, image, width, height, icon]) => ({
  title, description, image: `/images/showcase/${image}.webp`, width, height, icon,
}));

const workflow = [
  ['Upload Medical Record', 'Attach a PDF or TXT note to a visit.', FileText, 1],
  ['Extract Clinical Information', 'Turn documented symptoms, diagnoses and procedures into structured findings.', ScanLine, 2],
  ['Generate AI Coding Suggestions', 'See proposed standard codes and the excerpts behind them.', SquareCode, 2],
  ['Human Review and Approval', 'Have a reviewer accept, edit or reject suggestions and review modifiers.', ClipboardCheck, 3],
  ['Validate Payer and Claim Rules', 'Check approved codes against payer policies and claim edits.', ShieldCheck, 4],
  ['Assess Denial Risk', 'Consider advisory ML risk next to deterministic warnings.', BrainCircuit, 5],
  ['Estimate Reimbursement', 'Compare reviewed services with available rates and identify missing prices.', Calculator, 4],
  ['Prepare and Track Simulated Claims', 'Prepare a claim, submit it to the demonstration payer and manage follow-up.', Workflow, 6],
  ['Generate Reports', 'Export a PDF snapshot of the coding and validation evidence.', ChartNoAxesCombined, 7],
].map(([title, description, icon, screenshot]) => ({ title, description, icon, screenshot }));

function Preview({ item, className = '' }) {
  return <div className={`landing-preview ${className}`}>
    <span className="preview-label"><span className="status-dot" /> Synthetic application preview</span>
    <Image src={item.image} width={item.width} height={item.height} alt={`${item.title}: ${item.description}`}
      sizes="(max-width: 740px) 90vw, (max-width: 1050px) 60vw, 740px" />
  </div>;
}

export function WorkflowSection() {
  return <section id="workflow" className="landing-section landing-band" aria-labelledby="workflow-heading">
    <div className="landing-container">
      <SectionHeading eyebrow="03 / Workflow" title="From a clinical note to a reviewed claim." id="workflow-heading">
        Follow the nine steps. The model helps with the reading; people stay responsible for the decisions.
      </SectionHeading>
      <LandingTabs label="Clinical workflow steps" items={workflow} variant="workflow-tabs" vertical>
        {(step, index) => <>
          <p className="landing-eyebrow">Step {String(index + 1).padStart(2, '0')} / 09</p>
          <div className="workflow-progress" aria-hidden="true"><span style={{ '--step-progress': (index + 1) / workflow.length }} /></div>
          <h3>{step.title}</h3><p>{step.description}</p>
          <Preview item={gallery[step.screenshot]} />
        </>}
      </LandingTabs>
    </div>
  </section>;
}

export function ProductShowcase() {
  return <section id="showcase" className="landing-section landing-container" aria-labelledby="showcase-heading">
    <SectionHeading eyebrow="04 / Product tour" title="See MedCodeAI in action." id="showcase-heading">
      Explore actual workspace screenshots from a synthetic demonstration. They’re read-only previews of the application.
    </SectionHeading>
    <LandingTabs label="Product screenshots" items={gallery} variant="showcase-tabs">
      {item => <div className="showcase-layout">
        <Preview item={item} />
        <div className="showcase-caption">
          <div><h3>{item.title}</h3><p>{item.description}</p></div>
          <a href={item.image} target="_blank" rel="noreferrer" className="landing-text-link">
            View full image <ArrowUpRight size={16} aria-hidden="true" /><span className="sr-only"> (opens in a new tab)</span>
          </a>
        </div>
      </div>}
    </LandingTabs>
  </section>;
}
