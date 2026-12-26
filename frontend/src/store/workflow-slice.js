import { createSlice } from '@reduxjs/toolkit';
import { sessionCleared } from './session.js';

// Session-scoped handoff between coding, validation, risk and reimbursement.
const initialState = { selectedEncounterId: null };

const workflowSlice = createSlice({
  name: 'workflow',
  initialState,
  reducers: {
    setSelectedEncounter(state, action) {
      const id = Number(action.payload);
      state.selectedEncounterId = Number.isSafeInteger(id) && id > 0 ? id : null;
    },
  },
  extraReducers: builder => builder.addCase(sessionCleared, () => initialState),
});

export const { setSelectedEncounter } = workflowSlice.actions;

export const selectSelectedEncounterId = state => state.workflow.selectedEncounterId;

export default workflowSlice.reducer;
