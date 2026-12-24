'use client';

import { useId } from 'react';
import { LoaderCircle, Search, UploadCloud } from 'lucide-react';

export function Button({ variant = 'primary', busy, children, className = '', disabled, ...props }) {
  return <button type="button" {...props} className={`button button-${variant} ${className}`}
    disabled={disabled || busy} aria-busy={busy || undefined}>
    {busy && <LoaderCircle className="spinner" size={16} aria-hidden="true" />}{children}
  </button>;
}

export function Input({ label, error, hint, id, ...props }) {
  const auto = useId();
  const field = id ?? auto;
  return <div className="field">
    <label htmlFor={field}>{label}</label>
    <input {...props} id={field} aria-invalid={error ? true : undefined}
      aria-describedby={error || hint ? `${field}-help` : undefined} />
    {(error || hint) && <span id={`${field}-help`} className={error ? 'field-error' : 'muted'}>{error || hint}</span>}
  </div>;
}

export function SearchField({ value, onChange, label = 'Search', placeholder = 'Search…' }) {
  return <label className="search-field">
    <span className="sr-only">{label}</span><Search size={17} aria-hidden="true" />
    <input type="search" value={value} onChange={event => onChange(event.target.value)} placeholder={placeholder} />
  </label>;
}

export function Filter({ label, options, value, onChange }) {
  return <label className="filter-field">{label}
    <select value={value} onChange={event => onChange(event.target.value)}>
      {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  </label>;
}

export function FileUpload({ label = 'Choose a synthetic record', onChange, disabled, error }) {
  const id = useId();
  return <label className="upload-field" htmlFor={id}>
    <UploadCloud size={22} aria-hidden="true" />
    <strong>{label}</strong>
    <span id={`${id}-help`}>PDF or TXT · up to 10 MiB</span>
    <input id={id} type="file" accept=".pdf,.txt,application/pdf,text/plain" disabled={disabled}
      aria-invalid={error ? true : undefined} aria-describedby={`${id}-help${error ? ` ${id}-error` : ''}`}
      onChange={event => onChange(event.target.files[0] ?? null)} />
    {error && <span id={`${id}-error`} className="field-error">{error}</span>}
  </label>;
}
