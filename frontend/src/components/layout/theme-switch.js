'use client';

import { Monitor, Moon, Sun } from 'lucide-react';
import { useSyncExternalStore } from 'react';

const key = 'medcode-theme';
const options = { system: Monitor, light: Sun, dark: Moon };
function subscribe(callback) {
  window.addEventListener('medcode-theme', callback);
  window.addEventListener('storage', callback);
  return () => {
    window.removeEventListener('medcode-theme', callback);
    window.removeEventListener('storage', callback);
  };
}
function read() {
  const value = document.documentElement.dataset.theme;
  return Object.hasOwn(options, value) ? value : 'system';
}
export function ThemeSwitch() {
  const theme = useSyncExternalStore(subscribe, read, () => 'system');
  const Icon = options[theme];
  return <label className="theme-switch" title="Color theme">
    <Icon size={18} aria-hidden="true" />
    <span className="sr-only">Color theme</span>
    <select value={theme} onChange={event => {
      const value = event.target.value;
      document.documentElement.dataset.theme = value;
      try { localStorage.setItem(key, value); } catch {}
      window.dispatchEvent(new Event('medcode-theme'));
    }}>
      <option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option>
    </select>
  </label>;
}
