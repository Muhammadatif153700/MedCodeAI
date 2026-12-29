'use client';

import Image from 'next/image';
import { ContactRound, GitFork, Mail } from 'lucide-react';
import { useState } from 'react';
import { team } from '@/config/team';
import { SectionHeading } from './features';
import { ResponsibilityList } from './project';

export function SocialLinks({ github, linkedin, email, label }) {
  const links = [
    ['GitHub', github, GitFork], ['LinkedIn', linkedin, ContactRound], ['Email', email && `mailto:${email}`, Mail],
  ].filter(([, url]) => url);
  if (!links.length) return null;
  return <div className="landing-social">
    {links.map(([title, url, Icon]) => <a key={title} href={url} aria-label={`${label} on ${title === 'Email' ? 'email' : title}`} title={title}>
      <Icon size={17} aria-hidden="true" /><span>{title}</span>
    </a>)}
  </div>;
}

function Portrait({ member }) {
  const [failed, setFailed] = useState(false);
  return <div className="team-portrait" aria-hidden="true">
    {member.hasPhoto && member.image && !failed
      ? <Image src={member.image} alt="" fill sizes="78px" onError={() => setFailed(true)} />
      : <span>{member.initials}</span>}
  </div>;
}

export function Team() {
  return <section id="team" className="landing-section landing-container" aria-labelledby="team-heading">
    <SectionHeading eyebrow="08 / The team" title="Meet Our Team" id="team-heading">
      Four students brought together platform integration, clinical coding, validation and claims workflows.
    </SectionHeading>
    <div className="team-grid">
      {team.map(member => <article className="team-card" key={member.name}>
        <Portrait member={member} />
        <h3>{member.name}</h3><p>{member.role}</p>
        <ResponsibilityList items={member.responsibilities} />
        <SocialLinks {...member} label={member.name} />
      </article>)}
    </div>
  </section>;
}
