'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Building2, FileText, Lock, ShieldAlert, Wallet } from 'lucide-react';
import { useAuth } from '@/context/auth-context';
import { useApiQuery } from '@/hooks/use-api-query';
import { ContextDrawer, PageHeader } from '@/components/layout/workbench';
import { Tabs } from '@/components/ui/controls';
import { BentoGrid, Card, ErrorState, Skeleton, StatusBadge } from '@/components/ui/surfaces';
import { RateReferencesPanel } from '@/features/libraries/rates-panel';
import { PayersTab } from './payers-tab';
import { PlansTab } from './plans-tab';
import { RulesTab } from './rules-tab';
import { ClaimEditsTab } from './claim-edits-tab';
import { formatDate } from './helpers';
import styles from './shared.module.css';

function PayerPolicyDrawerContent({ payer, canReadRules }) {
  const billing = useAuth().user.role === 'BILLING_SPECIALIST';
  const { data: plansData, loading: plansLoading, error: plansError } = useApiQuery(
    payer ? '/payers/plans' : null,
    payer ? { payerId: payer.id, page: 1, limit: 50 } : null,
  );
  const { data: rulesData, loading: rulesLoading, error: rulesError } = useApiQuery(
    payer && canReadRules ? `/payers/rules/${payer.id}` : null,
  );

  if (!payer) {
    return (
      <div className={styles.drawerCard}>
        <h3><Building2 size={16} aria-hidden="true" /> No payer selected</h3>
        <p style={{ fontSize: 13 }}>
          Choose a payer in the Payers table to inspect its insurance plans and applicable policy rules here.
        </p>
      </div>
    );
  }

  const plans = Array.isArray(plansData) ? plansData : [];
  const rules = Array.isArray(rulesData) ? rulesData : [];

  return <>
    <div className={styles.drawerCard}>
      <h3><Building2 size={16} aria-hidden="true" /> {payer.name}</h3>
      <dl className={styles.drawerMeta}>
        <dt>Payer ID</dt><dd><code>#{payer.id}</code></dd>
        <dt>Contact</dt><dd>{payer.contact || 'Not specified'}</dd>
      </dl>
    </div>

    <div className={styles.drawerCard}>
      <h3><FileText size={16} aria-hidden="true" /> Insurance plans ({plans.length})</h3>
      {plansLoading ? (
        <Skeleton label="Loading payer plans" rows={2} />
      ) : plansError ? (
        <p style={{ fontSize: 13 }}>{plansError.message}</p>
      ) : !plans.length ? (
        <p style={{ fontSize: 13 }}>No plans are linked to this payer yet.</p>
      ) : (
        <ul style={{ display: 'grid', gap: 8, padding: 0, listStyle: 'none', margin: 0 }}>
          {plans.map(plan => (
            <li key={plan.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center', fontSize: 13 }}>
              <span>{plan.name} <code style={{ fontSize: 11 }}>#{plan.id}</code></span>
              <StatusBadge tone={plan.authRequired ? 'warning' : 'success'}>
                {plan.authRequired ? 'Auth req.' : 'No auth'}
              </StatusBadge>
            </li>
          ))}
        </ul>
      )}
    </div>

    <div className={styles.drawerCard}>
      <h3><ShieldAlert size={16} aria-hidden="true" /> Policy rules</h3>
      {!canReadRules ? (
        <p style={{ fontSize: 13, display: 'flex', gap: 6, alignItems: 'flex-start' }}>
          <Lock size={15} style={{ marginTop: 2 }} aria-hidden="true" />
          <span>Payer policy rules are restricted to Administrators and Billing specialists by the backend API.</span>
        </p>
      ) : rulesLoading ? (
        <Skeleton label="Loading payer rules" rows={2} />
      ) : rulesError ? (
        <p style={{ fontSize: 13 }}>{rulesError.message}</p>
      ) : !rules.length ? (
        <p style={{ fontSize: 13 }}>No policy rules configured for this payer.</p>
      ) : (
        <ul style={{ display: 'grid', gap: 10, padding: 0, listStyle: 'none', margin: 0 }}>
          {rules.map(rule => (
            <li key={rule.id} style={{ borderTop: '1px solid #ffffff20', paddingTop: 8, fontSize: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginBottom: 4 }}>
                <strong>{rule.ruleType}</strong>
                <span>Eff. {formatDate(rule.effectiveDate)}</span>
              </div>
              <div style={{ color: '#afe6dd', marginBottom: 4 }}>
                {rule.planId ? `Plan #${rule.planId}` : 'All plans (payer-wide)'}
              </div>
              <code style={{ fontSize: 11, wordBreak: 'break-word' }}>{JSON.stringify(rule.ruleJson)}</code>
            </li>
          ))}
        </ul>
      )}
    </div>

    <div className={styles.drawerCard}>
      <h3><Wallet size={16} aria-hidden="true" /> Related workflows</h3>
      <div style={{ display: 'grid', gap: 6, fontSize: 13 }}>
        <Link href="/validation">Open Claim validation</Link>
        {!billing && <Link href="/libraries">Browse coding libraries</Link>}
        {billing && <Link href="/reimbursement">Estimate reimbursement</Link>}
      </div>
    </div>
  </>;
}

export function PayersWorkbench() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const canReadRules = ['ADMIN', 'BILLING_SPECIALIST'].includes(user?.role);

  const [tab, setTab] = useState('payers');
  const [selectedPayer, setSelectedPayer] = useState(null);

  const { data: payerLookup, error: lookupError, reload: reloadPayers } = useApiQuery('/payers', { page: 1, limit: 100 });
  const { data: planLookup, reload: reloadPlans } = useApiQuery('/payers/plans', { page: 1, limit: 100 });

  const payerOptions = Array.isArray(payerLookup) ? payerLookup : [];
  const planOptions = Array.isArray(planLookup) ? planLookup : [];

  const tabItems = [
    {
      value: 'payers',
      label: 'Payers',
      content: (
        <PayersTab
          selectedPayer={selectedPayer}
          onSelectPayer={setSelectedPayer}
          onPayersChanged={() => { reloadPayers(); reloadPlans(); }}
        />
      ),
    },
    {
      value: 'plans',
      label: 'Insurance plans',
      content: <PlansTab payerOptions={payerOptions} onChanged={reloadPlans} />,
    },
    {
      value: 'rules',
      label: 'Payer rules',
      content: <RulesTab payerOptions={payerOptions} planOptions={planOptions} />,
    },
    {
      value: 'claim-edits',
      label: 'Claim-edit rules',
      content: <ClaimEditsTab />,
    },
    {
      value: 'rates',
      label: 'Rate references',
      content: <RateReferencesPanel payerOptions={payerOptions} />,
    },
  ];

  return <>
    <PageHeader
      title="Payer Management"
      description={isAdmin
        ? 'Manage payers, insurance plans, policy rules, claim edits, and contracted rates.'
        : 'Browse payers, plans, claim-edit rules, and role-appropriate policies (read-only).'}
    >
      <ContextDrawer title="Payer policies" defaultOpen>
        <PayerPolicyDrawerContent payer={selectedPayer} canReadRules={canReadRules} />
      </ContextDrawer>
    </PageHeader>

    <BentoGrid>
      <Card className="full">
        {lookupError && lookupError.status !== 403 && (
          <div style={{ marginBottom: 16 }}>
            <ErrorState title="Could not load payer reference list" message={lookupError.message} onRetry={reloadPayers} />
          </div>
        )}
        <Tabs label="Payer management sections" items={tabItems} value={tab} onChange={setTab} />
      </Card>
    </BentoGrid>
  </>;
}
