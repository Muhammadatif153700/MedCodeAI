'use client';

import { ArrowRight, BrainCircuit, Database, Layers3, Network, Server, ShieldCheck, SquareCode } from 'lucide-react';
import { LandingTabs } from './landing-tabs';
import { SectionHeading } from './features';

const stack = [
  ['Frontend', SquareCode, [
    ['Next.js', 'App routes and rendering'], ['React', 'Interactive views'], ['JavaScript', 'Application logic'],
    ['Tailwind CSS', 'Component styling'], ['Redux Toolkit', 'Shared workspace state'],
  ]],
  ['Backend & data', Database, [
    ['Node.js', 'Server runtime'], ['Express.js', 'Authenticated JSON API'], ['Prisma ORM', 'Typed data access'],
    ['PostgreSQL', 'Source of truth'], ['Neon', 'Hosted PostgreSQL'],
  ]],
  ['Artificial intelligence', BrainCircuit, [
    ['Python', 'Model runtime'], ['FastAPI', 'Authenticated inference API'], ['Groq', 'Hosted LLM inference'],
    ['GPT-OSS 120B', 'Extraction and coding assistance'],
    ['Compatibility classifier', 'Advisory code compatibility'], ['Denial-risk classifier', 'Advisory estimation of denial risk'],
  ]],
  ['Infrastructure & security', ShieldCheck, [
    ['JWT Authentication', 'Signed API sessions'], ['Redis', 'Shared cache and rate limits'],
    ['Bloom Filter', 'Fast code-membership hints'], ['Nginx Load Balancing', 'Routes traffic across Express replicas'],
    ['Docker', 'Reproducible services'], ['Render', 'Hosted deployment'], ['GitHub Actions', 'Automated verification'],
  ]],
];

const architecture = [
  {
    title: 'Web workspace', short: 'Browser', icon: SquareCode,
    description: 'Next.js renders the workspace. After approval and sign-in, the browser uses a JWT to call the protected API.',
    link: 'HTTPS to Nginx',
  },
  {
    title: 'Nginx ingress', short: 'Nginx', icon: Network,
    description: 'Nginx sends requests to either of two Express processes. Requests that mutate data are not automatically replayed.',
    link: 'Round-robin to Express',
  },
  {
    title: 'Express API', short: 'Express', icon: Server,
    description: 'The API enforces role permissions, applies payer rules and records audits. Redis shares rate limits and cache state; Bloom filters guide catalog lookups without replacing PostgreSQL.',
    link: 'Authorizes PostgreSQL and inference access',
  },
  {
    title: 'PostgreSQL on Neon', short: 'Neon', icon: Database,
    description: 'Prisma accesses PostgreSQL for encounters, references, audit history and hosted document storage.',
    link: 'Persistent application data',
  },
  {
    title: 'AI services', short: 'AI services', icon: BrainCircuit,
    description: 'Express calls Groq for clinical extraction and code suggestions, and authenticated FastAPI endpoints for compatibility and denial-risk models.',
    link: 'Advisory evidence returns to Express',
  },
];

export function Technology() {
  return <section id="technology" className="landing-section landing-technology landing-night" aria-labelledby="technology-heading">
    <div className="landing-container">
      <SectionHeading eyebrow="05 / Architecture" title="Built with Modern Technology" id="technology-heading">
        A responsive workspace, a guarded API and separate inference services. The system keeps the review decision with the user.
      </SectionHeading>
      <div className="stack-grid">
        {stack.map(([group, Icon, tools]) => <article key={group} className="stack-card">
          <Icon size={24} aria-hidden="true" /><h3>{group}</h3>
          <dl>{tools.map(([name, purpose]) => <div key={name}><dt>{name}</dt><dd>{purpose}</dd></div>)}</dl>
        </article>)}
      </div>
      <div className="architecture">
        <div className="architecture-heading"><Layers3 size={20} aria-hidden="true" /><h3>How the services connect</h3></div>
        <p className="architecture-route"><span>Browser</span><ArrowRight size={13} aria-hidden="true" /><span>Nginx</span>
          <ArrowRight size={13} aria-hidden="true" /><span>Express</span><ArrowRight size={13} aria-hidden="true" /><span>Neon · Redis · AI services</span></p>
        <LandingTabs label="Architecture components" items={architecture} variant="architecture-tabs">
          {item => <div className="architecture-detail">
            <div><h4>{item.title}</h4><p>{item.description}</p></div><span>{item.link}</span>
          </div>}
        </LandingTabs>
      </div>
    </div>
  </section>;
}
