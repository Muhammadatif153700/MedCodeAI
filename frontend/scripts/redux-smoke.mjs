// Phase 11 Redux Toolkit smoke tests (plain Node, no browser required).
// Run with: npm run test:redux
import assert from 'node:assert/strict';
import { makeStore } from '../src/store/index.js';
import { sessionCleared } from '../src/store/session.js';
import {
  setSelectedEncounter,
  selectSelectedEncounterId,
} from '../src/store/workflow-slice.js';
import {
  initCodingPicker,
  setCodingFilters,
  setCodingPage,
  openCodingRecord,
  selectCodingSuggestion,
  setCodingCategory,
  setCodingReviewFilter,
  setCodingDrawer,
  selectCodingPicker,
  selectCodingWorkbench,
} from '../src/store/coding-slice.js';
import {
  setLibraryTab,
  setLibrarySearch,
  setLibraryPage,
  selectLibraryTab,
  selectLibrarySearch,
  selectLibraryPage,
} from '../src/store/libraries-slice.js';
import {
  toggleRail,
  setEncounterListStatus,
  selectRailCollapsed,
  selectEncounterListStatus,
} from '../src/store/workspace-slice.js';

const results = [];
function check(name, fn) {
  fn();
  results.push(name);
  console.log(`  ok - ${name}`);
}

const store = makeStore();
const state = () => store.getState();

check('initial slices are empty and safe', () => {
  assert.deepEqual(state().workflow, { selectedEncounterId: null });
  assert.deepEqual(state().coding.picker, { encounterId: '', status: '', review: false, page: 1 });
  assert.equal(state().libraries.activeTab, 'icd10');
  assert.equal(state().workspace.railCollapsed, false);
  assert.equal(state().workspace.encounterListStatus, '');
});

check('workflow slice tracks the shared encounter selection', () => {
  store.dispatch(setSelectedEncounter(260));
  assert.equal(selectSelectedEncounterId(state()), 260);
  store.dispatch(setSelectedEncounter('not-an-id'));
  assert.equal(selectSelectedEncounterId(state()), null);
});

check('coding slice keeps picker filters and pagination', () => {
  store.dispatch(initCodingPicker({ encounterId: '260', status: 'ANALYZED', review: false }));
  assert.deepEqual(selectCodingPicker(state()), { encounterId: '260', status: 'ANALYZED', review: false, page: 1 });
  store.dispatch(setCodingPage(3));
  assert.equal(selectCodingPicker(state()).page, 3);
  store.dispatch(setCodingFilters({ encounterId: '115', status: 'UPLOADED' }));
  assert.deepEqual(selectCodingPicker(state()), { encounterId: '115', status: 'UPLOADED', review: false, page: 1 });
  // A deep-link remount with the linked encounter re-seeds the picker from it.
  store.dispatch(initCodingPicker({ encounterId: '260', status: 'ANALYZED', review: false }));
  assert.deepEqual(selectCodingPicker(state()), { encounterId: '260', status: 'ANALYZED', review: false, page: 1 });
  // Switching to review mode re-seeds status and page too.
  store.dispatch(setCodingPage(4));
  store.dispatch(initCodingPicker({ encounterId: '260', status: 'ANALYZED', review: true }));
  assert.deepEqual(selectCodingPicker(state()), { encounterId: '260', status: 'ANALYZED', review: true, page: 1 });
});

check('coding workbench selection, category, filter and drawer update', () => {
  store.dispatch(openCodingRecord(127));
  store.dispatch(selectCodingSuggestion(42));
  store.dispatch(setCodingCategory('CPT'));
  store.dispatch(setCodingReviewFilter('SUGGESTED'));
  store.dispatch(setCodingDrawer(true));
  assert.deepEqual(selectCodingWorkbench(state()), {
    recordId: 127,
    selectedSuggestionId: 42,
    category: 'CPT',
    reviewFilter: 'SUGGESTED',
    drawerOpen: true,
  });
  // Re-opening the same record keeps its UI state.
  store.dispatch(openCodingRecord(127));
  assert.equal(selectCodingWorkbench(state()).selectedSuggestionId, 42);
  // Opening a different record resets suggestion/category/filter/drawer.
  store.dispatch(openCodingRecord(128));
  assert.deepEqual(selectCodingWorkbench(state()), {
    recordId: 128,
    selectedSuggestionId: null,
    category: '',
    reviewFilter: '',
    drawerOpen: null,
  });
});

check('libraries slice keeps per-catalog search and page separately', () => {
  store.dispatch(setLibraryTab('cpt'));
  assert.equal(selectLibraryTab(state()), 'cpt');
  store.dispatch(setLibrarySearch({ catalog: 'cpt', search: '99213' }));
  store.dispatch(setLibraryPage({ catalog: 'cpt', page: 2 }));
  store.dispatch(setLibrarySearch({ catalog: 'icd10', search: 'J06' }));
  assert.equal(selectLibrarySearch(state(), 'cpt'), '99213');
  assert.equal(selectLibraryPage(state(), 'cpt'), 2);
  assert.equal(selectLibrarySearch(state(), 'icd10'), 'J06');
  assert.equal(selectLibraryPage(state(), 'icd10'), 1);
  assert.equal(selectLibrarySearch(state(), 'hcpcs'), '');
  store.dispatch(setLibrarySearch({ catalog: 'cpt', search: 'office' }));
  assert.equal(selectLibraryPage(state(), 'cpt'), 1, 'changing search resets page');
});

check('workspace slice shares rail and encounter status filter', () => {
  store.dispatch(toggleRail());
  store.dispatch(setEncounterListStatus('CODING_IN_PROGRESS'));
  assert.equal(selectRailCollapsed(state()), true);
  assert.equal(selectEncounterListStatus(state()), 'CODING_IN_PROGRESS');
});

check('session clear resets every slice (logout / account switch)', () => {
  store.dispatch(sessionCleared());
  assert.deepEqual(state().workflow, { selectedEncounterId: null });
  assert.deepEqual(state().coding.picker, { encounterId: '', status: '', review: false, page: 1 });
  assert.deepEqual(state().coding.workbench, {
    recordId: null,
    selectedSuggestionId: null,
    category: '',
    reviewFilter: '',
    drawerOpen: null,
  });
  assert.deepEqual(state().libraries, { activeTab: 'icd10', catalogs: {} });
  assert.deepEqual(state().workspace, { railCollapsed: false, encounterListStatus: '' });
});

check('store holds no token or clinical fields', () => {
  const serialized = JSON.stringify(state()).toLowerCase();
  for (const forbidden of ['token', 'password', 'diagnosis', 'summary', 'supportingtext', 'jwt', 'secret']) {
    assert.equal(serialized.includes(forbidden), false, `state must not contain "${forbidden}"`);
  }
});

check('Redux DevTools are disabled on the store', () => {
  let called = false;
  const previous = globalThis.window;
  globalThis.window = {
    __REDUX_DEVTOOLS_EXTENSION__: () => {
      called = true;
      return next => next;
    },
  };
  try {
    makeStore();
  } finally {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  }
  assert.equal(called, false, 'devtools extension must not be attached');
});

console.log(`Redux smoke tests passed: ${results.length}`);
