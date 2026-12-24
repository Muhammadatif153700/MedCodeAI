'use client';

import { useEffect, useId, useRef } from 'react';
import { Button } from './controls';

export function Dialog({ open, onClose, title, className = '', children }) {
  const ref = useRef(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);
  return <dialog ref={ref} className={className} aria-labelledby={titleId} onCancel={event => {
    event.preventDefault();
    onClose();
  }}>
    <h2 id={titleId}>{title}</h2>
    {children}
  </dialog>;
}

export function ConfirmDialog({ open, onClose, onConfirm, busy, title, description, confirmLabel = 'Confirm', destructive }) {
  return <Dialog open={open} onClose={() => { if (!busy) onClose(); }} title={title}>
    <p className="muted">{description}</p>
    <div className="dialog-actions">
      <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
      <Button variant={destructive ? 'danger' : 'primary'} onClick={onConfirm} busy={busy}>{confirmLabel}</Button>
    </div>
  </Dialog>;
}
