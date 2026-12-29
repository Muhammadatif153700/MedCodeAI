'use client';

import { Monitor, Moon, Sun } from 'lucide-react';
import { useSyncExternalStore } from 'react';

const key = 'medcode-theme';
const options = [
  { value: 'system', label: 'System', icon: Monitor },
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
];
const names = new Set(options.map(option => option.value));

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
  return names.has(value) ? value : 'light';
}
function apply(value) {
  document.documentElement.dataset.theme = value;
  try { localStorage.setItem(key, value); } catch {}
  window.dispatchEvent(new Event('medcode-theme'));
}

export function ThemeSwitch({ className = '' }) {
  const theme = useSyncExternalStore(subscribe, read, () => 'light');
  return <div className={`theme-switch ${className}`.trim()} role="group" aria-label="Color theme">
    {options.map(({ value, label, icon: Icon }) => <button key={value} type="button"
      className="theme-option" aria-pressed={theme === value} title={`${label} theme`}
      onClick={() => apply(value)}>
      <Icon size={14} aria-hidden="true" /><span>{label}</span>
    </button>)}
  </div>;
}
