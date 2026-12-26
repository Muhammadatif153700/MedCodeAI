'use client';

import { BookOpen } from 'lucide-react';
import { Button, Select, Tabs } from '@/components/ui/controls';
import { Card, EmptyState, EvidencePanel } from '@/components/ui/surfaces';
import { Badge } from '@/features/records/shared';
import { Decisions } from '@/features/review/decision';
import styles from '@/features/records/workflow.module.css';
import { codeOf, families, pending } from './workflow';

export function Clinical({ analysis }) {
  const clinical = analysis.extractedJson || {};
  const groups = ['diagnoses','symptoms','procedures','services','durations','terminology','medications']
    .filter(key => Array.isArray(clinical[key]) && clinical[key].length);
  return <Card className={styles.flow}>
    <div className={styles.heading}><h2>Extracted Clinical Information</h2><small>{analysis.modelName}</small></div>
    {clinical.summary && <p>{clinical.summary}</p>}
    <div className={styles.entries}>
      {groups.map(key => <div className={styles.entry} key={key}>
        <small>{key[0].toUpperCase()+key.slice(1)}</small>
        {clinical[key].map((value,i) => <p key={i}>{value}</p>)}
      </div>)}
    </div>
    {!groups.length && !clinical.summary && <p>No clinical information was returned.</p>}
  </Card>;
}

export function Evidence({ item }) {
  return <>
    <section><h3>{families[item.codeType]} · <code>{codeOf(item)}</code></h3>
      <p>{item.description}</p><p>Units: {item.units}</p><Badge status={item.reviewStatus}/>
    </section>
    <h3>AI explanation</h3>
    {item.reviewStatus === 'EDITED' && <p>This rationale applies to the original suggestion, before the reviewer edit.</p>}
    <p>{item.reason}</p>
    <EvidencePanel title="Supporting clinical text" source={`Analysis #${item.analysisId}`}>
      <blockquote>{item.supportingText}</blockquote>
    </EvidencePanel>
    {item.modifiers.map(m => <section key={m.modifierCode}>
      <strong>Modifier {m.modifierCode}</strong><p>{m.modifier?.description}</p><Badge status={m.reviewStatus}/>
    </section>)}
    {item.reviewComment && <section><h3>Reviewer feedback</h3><p>{item.reviewComment}</p></section>}
  </>;
}

export function Suggestions({ items, review, canDecide, refresh, show, category, setCategory, filter, setFilter }) {
  if (!items.length) return <Card><EmptyState title="No saved suggestions"
    description="The analysis returned no codes that passed the catalog and evidence checks."/></Card>;
  const tabs = Object.entries(families).map(([value,label]) => {
    const modifiers = value === 'modifiers';
    const rows = items.filter(item => modifiers
      ? item.modifiers.some(m => !filter || m.reviewStatus === filter)
      : item.codeType === value && (!filter || filter === item.reviewStatus));
    const count = modifiers ? rows.reduce((n,item) => n+item.modifiers.filter(m => !filter || m.reviewStatus === filter).length,0) : rows.length;
    return { value, label:`${label} (${count})`, content: <div className={styles.flow}>
      {rows.map(item => <article key={item.id} className={styles.suggestion} aria-label={`Suggestion ${codeOf(item)}`}>
        <div className={styles.heading}>
          <h3><code className={styles.code}>{codeOf(item)}</code> · {item.description}</h3>
          <Badge status={item.reviewStatus}/>
        </div>
        <p>Units: <code>{item.units}</code> · {families[item.codeType]}</p>
        <EvidencePanel title="Supporting text"><blockquote>{item.supportingText}</blockquote></EvidencePanel>
        <p><strong>{item.reviewStatus === 'EDITED' ? 'Original AI reasoning' : 'AI reasoning'}:</strong> {item.reason}</p>
        {item.reviewComment && <p>Reviewer feedback: {item.reviewComment}</p>}
        <div className={styles.row}>
          <Button variant="secondary" onClick={() => show(item)}><BookOpen size={16}/> View evidence</Button>
          {canDecide && !modifiers && pending(item) && <Decisions item={item} refresh={refresh}/>}
        </div>
        {item.modifiers.filter(m => !modifiers || !filter || m.reviewStatus === filter).map(m =>
          <div key={m.modifierCode} className={`${styles.detail} ${styles.modifier}`}>
            <div className={styles.heading}>
              <strong>Modifier {m.modifierCode} · {m.modifier?.description}</strong>
              <Badge status={m.reviewStatus}/>
            </div>
            {pending(m) && (['EDITED','REJECTED'].includes(item.reviewStatus)
              ? <p>Parent locked. Contact an administrator about this unresolved modifier.</p>
              : canDecide && <Decisions item={item} modifier={m} refresh={refresh}/>)}
          </div>)}
      </article>)}
      {!rows.length && <EmptyState title="No matches" description="Choose another category or review status."/>}
    </div> };
  });
  return <Card className={styles.flow}>
    <div className={styles.heading}><h2>{review ? 'Review suggestions' : 'Coding Suggestions'}</h2>
      <Select label="Review status" value={filter} onChange={e => setFilter(e.target.value)}>
        <option value="">All statuses</option><option value="SUGGESTED">Pending</option>
        <option value="ACCEPTED">Accepted</option><option value="EDITED">Edited</option><option value="REJECTED">Rejected</option>
      </Select>
    </div>
    {review && !canDecide && <p>Decisions require an encounter in coding progress.</p>}
    <Tabs label="Code category" items={tabs} value={category || items[0].codeType} onChange={setCategory}/>
  </Card>;
}
