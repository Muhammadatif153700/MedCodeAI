import { createSlice } from '@reduxjs/toolkit';
import { sessionCleared } from './session.js';

// Reference-library UI state: active catalog tab plus per-catalog search
// text and page number. Reference data itself still comes from the API.
const initialState = {
  activeTab: 'icd10',
  catalogs: {},
};

function catalogKey(value) {
  return typeof value === 'string' && value ? value.slice(0, 32) : 'default';
}

function entryFor(state, key) {
  if (!state.catalogs[key]) state.catalogs[key] = { search: '', page: 1 };
  return state.catalogs[key];
}

const librariesSlice = createSlice({
  name: 'libraries',
  initialState,
  reducers: {
    setLibraryTab(state, action) {
      const tab = String(action.payload || '').slice(0, 24);
      if (tab) state.activeTab = tab;
    },
    setLibrarySearch(state, action) {
      const key = catalogKey(action.payload?.catalog);
      const entry = entryFor(state, key);
      entry.search = String(action.payload?.search ?? '').slice(0, 120);
      entry.page = 1;
    },
    setLibraryPage(state, action) {
      const key = catalogKey(action.payload?.catalog);
      const entry = entryFor(state, key);
      const page = Number(action.payload?.page);
      entry.page = Number.isInteger(page) && page > 0 ? page : 1;
    },
  },
  extraReducers: builder => builder.addCase(sessionCleared, () => initialState),
});

export const { setLibraryTab, setLibrarySearch, setLibraryPage } = librariesSlice.actions;

export const selectLibraryTab = state => state.libraries.activeTab;
export const selectLibrarySearch = (state, catalog) => state.libraries.catalogs[catalog]?.search ?? '';
export const selectLibraryPage = (state, catalog) => state.libraries.catalogs[catalog]?.page ?? 1;

export default librariesSlice.reducer;
