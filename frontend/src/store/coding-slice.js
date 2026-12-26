import { createSlice } from '@reduxjs/toolkit';
import { sessionCleared } from './session.js';

// Record/coding workflow state: record search filters, pagination,
// selected suggestion id, category tab, review-status filter and evidence
// drawer. Stores identifiers and filter strings only, never clinical text.
const initialState = {
  picker: { encounterId: '', status: '', review: false, page: 1 },
  workbench: {
    recordId: null,
    selectedSuggestionId: null,
    category: '',
    reviewFilter: '',
    drawerOpen: null,
  },
};

const codingSlice = createSlice({
  name: 'coding',
  initialState,
  reducers: {
    initCodingPicker(state, action) {
      const { encounterId = '', status = '', review = false } = action.payload || {};
      const picker = state.picker;
      if (picker.review === review && picker.encounterId === encounterId) return;
      state.picker = { encounterId, status, review, page: 1 };
    },
    setCodingFilters(state, action) {
      const encounterId = String(action.payload?.encounterId ?? '').slice(0, 20);
      const status = String(action.payload?.status ?? '').slice(0, 24);
      state.picker.encounterId = encounterId;
      state.picker.status = status;
      state.picker.page = 1;
    },
    setCodingPage(state, action) {
      const page = Number(action.payload);
      state.picker.page = Number.isInteger(page) && page > 0 ? page : 1;
    },
    openCodingRecord(state, action) {
      const recordId = Number(action.payload);
      const id = Number.isInteger(recordId) && recordId > 0 ? recordId : null;
      if (state.workbench.recordId === id) return;
      state.workbench = { ...initialState.workbench, recordId: id };
    },
    selectCodingSuggestion(state, action) {
      const id = Number(action.payload);
      state.workbench.selectedSuggestionId = Number.isInteger(id) && id > 0 ? id : null;
    },
    setCodingCategory(state, action) {
      state.workbench.category = typeof action.payload === 'string' ? action.payload.slice(0, 24) : '';
    },
    setCodingReviewFilter(state, action) {
      state.workbench.reviewFilter = typeof action.payload === 'string' ? action.payload.slice(0, 24) : '';
    },
    setCodingDrawer(state, action) {
      state.workbench.drawerOpen = Boolean(action.payload);
    },
  },
  extraReducers: builder => builder.addCase(sessionCleared, () => initialState),
});

export const {
  initCodingPicker,
  setCodingFilters,
  setCodingPage,
  openCodingRecord,
  selectCodingSuggestion,
  setCodingCategory,
  setCodingReviewFilter,
  setCodingDrawer,
} = codingSlice.actions;

export const selectCodingPicker = state => state.coding.picker;
export const selectCodingWorkbench = state => state.coding.workbench;

export default codingSlice.reducer;
