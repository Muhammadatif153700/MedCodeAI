import { createAction } from '@reduxjs/toolkit';

/**
 * Dispatched on sign-out and whenever a new session is established so every
 * slice drops user-specific workflow state (selected records, filters, etc.).
 * No token, password or clinical content is ever stored in the store.
 */
export const sessionCleared = createAction('session/cleared');
