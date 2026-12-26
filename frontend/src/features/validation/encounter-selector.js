'use client';

import { useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { RefreshCw, CalendarDays } from 'lucide-react';
import { useApiQuery } from '@/hooks/use-api-query';
import { selectEncounterListStatus, setEncounterListStatus } from '@/store/workspace-slice';
import { selectSelectedEncounterId } from '@/store/workflow-slice';
import { Button, Filter, Input, Select } from '@/components/ui/controls';
import { ErrorState, Skeleton, StatusBadge } from '@/components/ui/surfaces';
import {
  ENCOUNTER_STATUS_TONES,
  errorSummary,
  formatDate,
  formatPosLabel,
  parsePositiveInt,
} from '@/features/payers/helpers';
import styles from '@/features/payers/shared.module.css';

const STATUS_OPTIONS = [
  { value: '', label: 'All statuses' },
  { value: 'OPEN', label: 'OPEN' },
  { value: 'CODING_IN_PROGRESS', label: 'CODING_IN_PROGRESS' },
  { value: 'VALIDATED', label: 'VALIDATED' },
  { value: 'CLAIM_SUBMITTED', label: 'CLAIM_SUBMITTED' },
  { value: 'CLOSED', label: 'CLOSED' },
];

export function EncounterSelector({
  selectedId,
  onSelect,
  encounter,
  encounterLoading,
  encounterError,
  onReloadEncounter,
  title = 'Select encounter',
}) {
  const dispatch = useDispatch();
  const statusFilter = useSelector(selectEncounterListStatus);
  const recentId = useSelector(selectSelectedEncounterId);
  const [manualId, setManualId] = useState('');
  const [manualError, setManualError] = useState('');

  const { data: listData, error: listError, loading: listLoading, reload: reloadList } = useApiQuery('/encounters', {
    page: 1,
    limit: 50,
    ...(statusFilter ? { status: statusFilter } : {}),
  });
  const encounters = Array.isArray(listData) ? listData : [];

  function applyManualId(event) {
    event.preventDefault();
    const parsed = parsePositiveInt(manualId);
    if (!parsed) {
      setManualError('Enter a valid positive encounter ID.');
      return;
    }
    setManualError('');
    onSelect(parsed);
  }

  return <>
    <div className={styles.sectionHeader}>
      <div>
        <h2>{title}</h2>
        <p>Choose an encounter from the list or load one by ID from coding review.</p>
      </div>
      <div className={styles.rowActions}>
        {!selectedId && recentId && (
          <Button variant="secondary" onClick={() => onSelect(recentId)}>Resume encounter #{recentId}</Button>
        )}
        <Button variant="secondary" onClick={() => { reloadList(); onReloadEncounter?.(); }}>
          <RefreshCw size={15} aria-hidden="true" /> Refresh
        </Button>
      </div>
    </div>

    <div className={styles.toolbar}>
      <div className={styles.toolbarFilter}>
        <Filter
          label="Status filter"
          value={statusFilter}
          onChange={value => dispatch(setEncounterListStatus(value))}
          options={STATUS_OPTIONS}
        />
      </div>
      <div className={styles.toolbarSearch}>
        {listLoading ? (
          <Skeleton label="Loading encounters" rows={1} />
        ) : listError ? (
          <ErrorState title="Could not list encounters" message={errorSummary(listError)} onRetry={reloadList} />
        ) : (
          <Select
            label="Encounter"
            value={selectedId ? String(selectedId) : ''}
            onChange={e => onSelect(parsePositiveInt(e.target.value))}
          >
            <option value="">
              {encounters.length ? 'Choose an encounter…' : 'No encounters found for this filter'}
            </option>
            {encounters.map(item => (
              <option key={item.id} value={item.id}>
                #{item.id} · {item.patient?.name || `Patient #${item.patientId}`} · {item.payer?.name || `Payer #${item.payerId}`} · {formatDate(item.encounterDate)} · {item.status}
              </option>
            ))}
          </Select>
        )}
      </div>
      <form onSubmit={applyManualId} style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
        <div style={{ width: 150 }}>
          <Input
            label="Encounter ID"
            inputMode="numeric"
            placeholder="e.g. 12"
            value={manualId}
            error={manualError}
            onChange={e => setManualId(e.target.value)}
          />
        </div>
        <Button type="submit" variant="secondary">Load</Button>
      </form>
    </div>

    {encounterLoading ? (
      <Skeleton label="Loading selected encounter" rows={2} />
    ) : encounterError ? (
      <ErrorState
        title={encounterError.status === 404 ? `Encounter #${selectedId} not found` : 'Could not load encounter'}
        message={errorSummary(encounterError)}
        onRetry={onReloadEncounter}
      />
    ) : encounter ? (
      <dl className={styles.metaGrid} style={{ marginTop: 12 }}>
        <div className={styles.metaItem}>
          <dt>Encounter</dt>
          <dd className={styles.chipRow}>
            <code>#{encounter.id}</code>
            <StatusBadge tone={ENCOUNTER_STATUS_TONES[encounter.status] || 'neutral'}>
              {encounter.status}
            </StatusBadge>
          </dd>
        </div>
        <div className={styles.metaItem}>
          <dt>Patient</dt>
          <dd>{encounter.patient?.name || `Patient #${encounter.patientId}`}</dd>
        </div>
        <div className={styles.metaItem}>
          <dt>Provider</dt>
          <dd>{encounter.provider?.name || `Provider #${encounter.providerId}`}</dd>
        </div>
        <div className={styles.metaItem}>
          <dt>Payer / Plan</dt>
          <dd>
            {encounter.payer?.name || `Payer #${encounter.payerId}`} · {encounter.plan?.name || `Plan #${encounter.planId}`}
            {encounter.plan?.authRequired && (
              <div style={{ marginTop: 4 }}><StatusBadge tone="warning">Plan requires auth</StatusBadge></div>
            )}
          </dd>
        </div>
        <div className={styles.metaItem}>
          <dt><CalendarDays size={12} style={{ display: 'inline', marginRight: 4 }} aria-hidden="true" />Service date</dt>
          <dd><code>{formatDate(encounter.encounterDate)}</code></dd>
        </div>
        <div className={styles.metaItem}>
          <dt>Place of service</dt>
          <dd>{formatPosLabel(encounter.placeOfService)}</dd>
        </div>
      </dl>
    ) : null}
  </>;
}
