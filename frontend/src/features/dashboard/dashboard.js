'use client';

import Link from 'next/link';
import { Activity, AlertTriangle, CheckCircle2, ClipboardList, FileText, Users } from 'lucide-react';
import { useApiQuery } from '@/hooks/use-api-query';
import { PageHeader, ContextDrawer } from '@/components/layout/workbench';
import { BentoGrid, Card, EmptyState, ErrorState, Skeleton, StatCard, StatusBadge } from '@/components/ui/surfaces';
import { roleLabels } from '@/lib/navigation';
import { useAuth } from '@/context/auth-context';
import { routeFor } from '@/lib/navigation';

const destinations = {
  REVIEW_ACCOUNTS:'/users', VIEW_AUDIT_LOGS:'/audit-logs', MANAGE_PAYERS:'/payers',
  FOLLOW_UP_CLAIMS:'/follow-up', VALIDATE_ENCOUNTER:'/validation', ESTIMATE_REIMBURSEMENT:'/reimbursement',
  ANALYZE_RECORD:'/coding', REVIEW_SUGGESTIONS:'/review', VIEW_REPORTS:'/reports', OPEN_CHAT:'/chat',
};

const value = (object, key) => object?.[key] ?? object?.data?.[key];
const mapEntries = object => Object.entries(object || {}).map(([name, count]) => ({ name, count }));

export function Dashboard() {
  const { user } = useAuth();
  const summary = useApiQuery('/dashboard/summary');
  const statistics = useApiQuery('/dashboard/statistics');
  const activity = useApiQuery('/dashboard/recent-activity', { limit: 5 });
  const failed = [summary, statistics, activity].find(item => item.error);
  const loading = [summary, statistics, activity].some(item => item.loading);
  if (loading) return <><PageHeader title="Dashboard" description="Your role-aware clinical and billing overview." /><Skeleton label="Loading dashboard" rows={6} /></>;
  if (failed) return <><PageHeader title="Dashboard" description="Your role-aware clinical and billing overview." /><ErrorState message={failed.error.message} onRetry={() => { summary.reload(); statistics.reload(); activity.reload(); }} /></>;
  const encounterStatus = mapEntries(value(statistics.data, 'encounterStatus'));
  const claimStatus = mapEntries(value(statistics.data, 'claimStatus'));
  const analyses = value(activity.data, 'analyses') || [];
  return <>
    <PageHeader title="Dashboard" description={`${roleLabels[user.role]} · live API-backed activity`}>
      <ContextDrawer title="Quick actions">
        <p className="muted">Actions available to your role.</p>
        <div className="stack-actions">{summary.data.quickActions?.map(action=>{
          const route = routeFor(destinations[action] || '');
          return route?.roles.includes(user.role) && <Link key={action} className="button button-secondary" href={route.href}>{route.title}</Link>;
        })}</div>
      </ContextDrawer>
    </PageHeader>
    <BentoGrid className="dashboard-bento">
      <StatCard label="Total encounters" value={value(summary.data, 'totalEncounters')} icon={Users} />
      <StatCard label="Records analyzed" value={value(summary.data, 'recordsAnalyzed')} icon={FileText} />
      <StatCard label="Pending reviews" value={value(summary.data, 'pendingReviews')} icon={ClipboardList} />
      <StatCard label="Potential denial risks" value={value(summary.data, 'potentialDenialRisks')} icon={AlertTriangle} />
      {value(summary.data, 'pendingApprovals') !== undefined && <StatCard label="Pending approvals" value={value(summary.data, 'pendingApprovals')} icon={CheckCircle2} />}
      {value(summary.data, 'claimsRequiringFollowUp') !== undefined && <StatCard label="Claims needing follow-up" value={value(summary.data, 'claimsRequiringFollowUp')} icon={Activity} />}
      <Card className="wide"><h2>Encounter status</h2>{encounterStatus.length ? <div className="status-list">{encounterStatus.map(item => <div key={item.name}><span>{item.name}</span><strong>{item.count}</strong></div>)}</div> : <EmptyState title="No encounter status" description="The API has not returned status data for this range." />}</Card>
      {claimStatus.length > 0 && <Card className="wide"><h2>Claim status</h2><div className="status-list">{claimStatus.map(item => <div key={item.name}><span>{item.name}</span><strong>{item.count}</strong></div>)}</div></Card>}
      <Card className="full"><h2>Recent activity</h2>{analyses.length ? <div className="activity-list">{analyses.map(item => <div key={item.id}>
        <Activity size={16}/><span className="numeric">Analysis #{item.id}</span>
        <StatusBadge tone={item.status === 'ANALYZED' ? 'success' : item.status === 'FAILED' ? 'danger' : 'warning'}>{item.status}</StatusBadge>
        <time>{item.createdAt ? new Date(item.createdAt).toLocaleString() : '—'}</time>
      </div>)}</div> : <EmptyState title="No recent activity" description="Activity will appear here as you work with synthetic encounters." />}</Card>
    </BentoGrid>
  </>;
}
