'use client';

import { useId, useState } from 'react';
import { LoaderCircle, Search, UploadCloud } from 'lucide-react';

export function Button({ variant = 'primary', busy, children, className = '', disabled, ...props }) {
  return <button type="button" {...props} className={`button button-${variant} ${className}`}
    disabled={disabled || busy} aria-busy={busy || undefined}>
    {busy && <LoaderCircle className="spinner" size={16} aria-hidden="true" />}{children}
  </button>;
}

export function IconButton({ label, children, ...props }) {
  return <button type="button" className="icon-button" title={label} aria-label={label} {...props}>{children}</button>;
}

export function Input({ label, error, hint, id, as: Control = 'input', ...props }) {
  const auto = useId();
  const field = id ?? auto;
  return <div className="field">
    <label htmlFor={field}>{label}</label>
    <Control {...props} id={field} aria-invalid={error ? true : undefined}
      aria-describedby={error || hint ? `${field}-help` : undefined} />
    {(error || hint) && <span id={`${field}-help`} className={error ? 'field-error' : 'muted'}>{error || hint}</span>}
  </div>;
}

export function Textarea(props) { return <Input {...props} as="textarea" />; }
export function Select(props) { return <Input {...props} as="select" />; }

export function Tabs({ label, items, value, onChange }) {
  const id = useId();
  const active = items.find(item => item.value === value);
  return <>
    <div role="tablist" aria-label={label} className="tabs">
      {items.map((item, index) => <button key={item.value} type="button" role="tab"
        id={`${id}-${index}`} aria-controls={`${id}-panel`} aria-selected={item === active}
        tabIndex={item === active ? 0 : -1} onClick={() => onChange(item.value)}
        onKeyDown={event => {
          const next = { ArrowLeft: (index + items.length - 1) % items.length, ArrowRight: (index + 1) % items.length,
            Home: 0, End: items.length - 1 }[event.key];
          if (next === undefined) return;
          event.preventDefault();
          event.currentTarget.parentElement.children[next].focus();
          onChange(items[next].value);
        }}>{item.label}</button>)}
    </div>
    <div role="tabpanel" tabIndex={0} id={`${id}-panel`} aria-labelledby={`${id}-${items.indexOf(active)}`}>{active?.content}</div>
  </>;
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
  const [file, setFile] = useState(null);
  const [dragging, setDragging] = useState(false);
  function choose(selected) {
    setFile(selected);
    onChange(selected);
  }
  return <label className="upload-field" htmlFor={id} data-dragging={dragging}
    onDragOver={event => { event.preventDefault(); setDragging(!disabled); }}
    onDragLeave={() => setDragging(false)}
    onDrop={event => {
      event.preventDefault();
      setDragging(false);
      if (!disabled && event.dataTransfer.files.length === 1) choose(event.dataTransfer.files[0]);
    }}>
    <UploadCloud size={22} aria-hidden="true" />
    <strong>{label}</strong>
    <span id={`${id}-help`}>Drop one PDF or TXT here · up to 10 MiB</span>
    <input id={id} type="file" accept=".pdf,.txt,application/pdf,text/plain" disabled={disabled}
      aria-invalid={error ? true : undefined} aria-describedby={`${id}-help${error ? ` ${id}-error` : ''}`}
      className="sr-only" onChange={event => { choose(event.target.files[0] ?? null); event.target.value = ''; }} />
    <span className="button button-secondary">Browse files</span>
    <span role="status">{file?.name}</span>
    {error && <span id={`${id}-error`} className="field-error">{error}</span>}
  </label>;
}
