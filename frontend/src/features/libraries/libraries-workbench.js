'use client';

import Link from 'next/link';
import { useDispatch, useSelector } from 'react-redux';
import { BookOpen, Info } from 'lucide-react';
import { useAuth } from '@/context/auth-context';
import { useApiQuery } from '@/hooks/use-api-query';
import { selectLibraryTab, setLibraryTab } from '@/store/libraries-slice';
import { ContextDrawer, PageHeader } from '@/components/layout/workbench';
import { Tabs } from '@/components/ui/controls';
import { BentoGrid, Card } from '@/components/ui/surfaces';
import { CodeLibraryPanel } from './code-library-panel';
import { RateReferencesPanel } from './rates-panel';
import styles from '@/features/payers/shared.module.css';

export function LibrariesWorkbench() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const dispatch = useDispatch();
  const tab = useSelector(selectLibraryTab);

  const { data: payerLookup } = useApiQuery(isAdmin ? '/payers' : null, isAdmin ? { page: 1, limit: 100 } : null);
  const payerOptions = Array.isArray(payerLookup) ? payerLookup : [];

  const tabItems = [
    {
      value: 'icd10',
      label: 'ICD-10-CM',
      content: (
        <CodeLibraryPanel
          endpoint="/payers/icd10"
          catalogKey="icd10"
          label="ICD-10-CM codes"
          codePlaceholder="e.g. J06.9"
          descriptionHint="Diagnosis codes validated against AI coding suggestions."
        />
      ),
    },
    {
      value: 'cpt',
      label: 'CPT',
      content: (
        <CodeLibraryPanel
          endpoint="/payers/cpt"
          catalogKey="cpt"
          label="CPT codes"
          codePlaceholder="e.g. 99213"
          descriptionHint="Current Procedural Terminology codes used in coding, claim edits, and rate schedules."
        />
      ),
    },
    {
      value: 'hcpcs',
      label: 'HCPCS',
      content: (
        <CodeLibraryPanel
          endpoint="/payers/hcpcs"
          catalogKey="hcpcs"
          label="HCPCS codes"
          codePlaceholder="e.g. G0438"
          descriptionHint="Level II procedure, supply, and service codes."
        />
      ),
    },
    {
      value: 'modifiers',
      label: 'Modifiers',
      content: (
        <CodeLibraryPanel
          endpoint="/payers/modifiers"
          catalogKey="modifiers"
          label="Modifiers"
          codePlaceholder="e.g. 25"
          descriptionHint="Procedure modifiers referenced by coding review and REQUIRE_MODIFIER edits."
        />
      ),
    },
    {
      value: 'rates',
      label: 'Rate references',
      content: <RateReferencesPanel payerOptions={payerOptions} />,
    },
  ];

  return <>
    <PageHeader
      title="Coding Libraries"
      description={isAdmin
        ? 'Browse and maintain ICD-10-CM, CPT, HCPCS, modifier, and rate reference catalogs.'
        : 'Browse ICD-10-CM, CPT, HCPCS, and modifier catalogs (read-only).'}
    >
      <ContextDrawer title="Catalog guidance" defaultOpen={false}>
        <div className={styles.drawerCard}>
          <h3><BookOpen size={16} aria-hidden="true" /> Permissions</h3>
          <p style={{ fontSize: 13 }}>
            {isAdmin
              ? 'Administrators can add, update descriptions, and delete unreferenced codes and rate references.'
              : 'Coders can read ICD-10-CM, CPT, HCPCS, and modifiers. Rate references require Administrator or Billing specialist access.'}
          </p>
        </div>
        <div className={styles.drawerCard}>
          <h3><Info size={16} aria-hidden="true" /> Reference integrity</h3>
          <p style={{ fontSize: 13 }}>
            Codes referenced by coding suggestions, claim-edit rules, or rate schedules are protected against deletion (`409 Conflict`). Changes to rate schedules can invalidate prior validation evidence.
          </p>
        </div>
        <div className={styles.drawerCard}>
          <h3>Related modules</h3>
          <div style={{ display: 'grid', gap: 6, fontSize: 13 }}>
            <Link href="/payers">Payers &amp; plans</Link>
            <Link href="/validation">Claim validation</Link>
          </div>
        </div>
      </ContextDrawer>
    </PageHeader>

    <BentoGrid>
      <Card className="full">
        <Tabs label="Coding library catalogs" items={tabItems} value={tab} onChange={value => dispatch(setLibraryTab(value))} />
      </Card>
    </BentoGrid>
  </>;
}
