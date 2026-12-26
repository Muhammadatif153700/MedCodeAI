import { createSlice } from '@reduxjs/toolkit';
import { sessionCleared } from './session.js';

// Shared workspace UI state: navigation rail collapsed flag and the encounter
// status filter shared by the validation, denial-risk and reimbursement
// encounter selectors.
const initialState = {
  railCollapsed: false,
  encounterListStatus: '',
};

const workspaceSlice = createSlice({
  name: 'workspace',
  initialState,
  reducers: {
    toggleRail(state) {
      state.railCollapsed = !state.railCollapsed;
    },
    setEncounterListStatus(state, action) {
      state.encounterListStatus = typeof action.payload === 'string' ? action.payload.slice(0, 24) : '';
    },
  },
  extraReducers: builder => builder.addCase(sessionCleared, () => initialState),
});

export const { toggleRail, setEncounterListStatus } = workspaceSlice.actions;

export const selectRailCollapsed = state => state.workspace.railCollapsed;
export const selectEncounterListStatus = state => state.workspace.encounterListStatus;

export default workspaceSlice.reducer;
