import { useEffect, useState } from 'react';
import { useAuth } from '@/context/auth-context';

export const codeOf = item => item.icd10Code || item.cptCode || item.hcpcsCode;
export const pending = item => item.reviewStatus === 'SUGGESTED';
export const families = { ICD10: 'ICD-10-CM', CPT: 'CPT', HCPCS: 'HCPCS', modifiers: 'Modifiers' };

export function progress(items) {
  // Rejected parents and their modifiers are excluded from the validation snapshot.
  const decisions = items.flatMap(item => item.reviewStatus === 'REJECTED' ? [item] : [item, ...item.modifiers]);
  const remaining = decisions.filter(pending).length;
  const approved = items.filter(item => ['ACCEPTED','EDITED'].includes(item.reviewStatus) && codeOf(item));
  return { remaining, total: decisions.length, approved: approved.length };
}

// Read every page, including suggestions on sibling records, before offering validation.
export function useEncounterReview(encounterId, revision) {
  const { api } = useAuth();
  const [result, setResult] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const key = `${encounterId}:${revision}:${attempt}`;
  useEffect(() => {
    if (!encounterId) return;
    const controller = new AbortController();
    async function load() {
      const items = [];
      let page = 1;
      let meta;
      do {
        const response = await api('/coding/suggestions', {
          query: { encounterId, page, limit: 100 }, signal: controller.signal,
        });
        items.push(...response.data);
        meta = response.meta;
        page++;
      } while (page <= meta.totalPages);
      if (new Set(items.map(item => item.id)).size !== meta.total || items.length !== meta.total) {
        throw Error('Suggestions changed during loading. Refresh to verify the review.');
      }
      return progress(items);
    }
    load().then(data => {
      if (!controller.signal.aborted) setResult({ key,data });
    },error => {
      if (!controller.signal.aborted) setResult({ key,error });
    });
    return () => controller.abort();
  },[api,encounterId,key]);
  const current = result?.key === key ? result : null;
  return { ...current, loading: !!encounterId && !current, reload: () => setAttempt(n => n+1) };
}
