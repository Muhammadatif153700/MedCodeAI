import { configureStore } from '@reduxjs/toolkit';
import workflow from './workflow-slice.js';
import coding from './coding-slice.js';
import libraries from './libraries-slice.js';
import workspace from './workspace-slice.js';

/**
 * Creates a fresh in-memory Redux store. State is never persisted to browser
 * storage and Redux DevTools are disabled so no workflow identifiers are
 * exposed through the extension. JWT tokens stay in the auth context ref.
 */
export function makeStore() {
  return configureStore({
    reducer: { workflow, coding, libraries, workspace },
    devTools: false,
    middleware: getDefaultMiddleware => getDefaultMiddleware({
      serializableCheck: true,
      immutableCheck: true,
    }),
  });
}

export { sessionCleared } from './session.js';
