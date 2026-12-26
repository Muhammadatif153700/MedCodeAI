'use client';

import { useEffect } from 'react';
import { useDispatch } from 'react-redux';
import { setSelectedEncounter } from './workflow-slice.js';

/**
 * Keeps the Redux workflow slice aligned with the encounter id in the URL.
 * The URL selects the resource to query; Redux remembers it for the
 * shared selector's explicit resume action.
 */
export function useWorkflowEncounter(urlEncounterId) {
  const dispatch = useDispatch();
  useEffect(() => {
    if (urlEncounterId) dispatch(setSelectedEncounter(urlEncounterId));
  }, [dispatch, urlEncounterId]);

  const selectEncounter = nextId => dispatch(setSelectedEncounter(nextId ?? null));
  return selectEncounter;
}
