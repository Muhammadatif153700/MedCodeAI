'use client';

import { ClipboardCheck, FileText, ReceiptText, ShieldCheck } from 'lucide-react';
import { SectionHeading } from './features';
import { LandingTabs } from './landing-tabs';
import { ResponsibilityList } from './project';

const roles = [
  {
    title: 'Administrator', icon: ShieldCheck,
    description: 'Keep the workspace accountable and give approved users the permissions they need.',
    tasks: ['Approve account requests and assign roles', 'Manage active accounts', 'Maintain payer and code references', 'Review audit events'],
  },
  {
    title: 'Coder', icon: FileText,
    description: 'Start with the encounter documentation and prepare evidence for the coding reviewer.',
    tasks: ['Upload and manage medical record documents', 'Manage clinical visit documentation', 'Run AI coding analysis', 'Inspect evidence and proposed codes'],
  },
  {
    title: 'Reviewer', icon: ClipboardCheck,
    description: 'Use the source evidence to make and document decisions about suggested codes.',
    tasks: ['Review codes and modifiers', 'Accept, edit or reject suggestions as supported', 'Read authorized report details'],
  },
  {
    title: 'Billing Specialist', icon: ReceiptText,
    description: 'Check claim readiness and work the simulated billing queue.',
    tasks: ['Run claim validation and acknowledge advisory evidence', 'Estimate reimbursement from rate references', 'Submit and follow up on simulated claims', 'Generate and export reports'],
  },
];

export function Roles() {
  return <section id="roles" className="landing-section landing-container" aria-labelledby="roles-heading">
    <SectionHeading eyebrow="06 / People & permissions" title="One Platform. Four Specialized Roles." id="roles-heading">
      Roles determine what each person can see and do. Workspace access requires an approved account.
    </SectionHeading>
    <LandingTabs label="Workspace roles" items={roles} variant="role-tabs">
      {role => <div className="role-preview">
        <div><span className="feature-icon"><role.icon size={26} aria-hidden="true" /></span><h3>{role.title}</h3><p>{role.description}</p></div>
        <ResponsibilityList items={role.tasks} />
      </div>}
    </LandingTabs>
  </section>;
}
