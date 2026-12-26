'use client';

import { useState } from 'react';
import { Provider } from 'react-redux';
import { makeStore } from './index.js';

export function StoreProvider({ children }) {
  // Lazy initializer creates one in-memory store per browser session.
  const [store] = useState(makeStore);
  return <Provider store={store}>{children}</Provider>;
}
