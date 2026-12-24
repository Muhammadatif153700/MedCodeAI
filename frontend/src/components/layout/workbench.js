'use client';

import { useState, useSyncExternalStore } from 'react';
import { PanelRight, X, ChevronLeft } from 'lucide-react';
import { Dialog } from '@/components/ui/dialog';

const compact = () => window.matchMedia('(max-width: 1199px)');
function subscribe(callback) {
  const media = compact();
  media.addEventListener('change', callback);
  return () => media.removeEventListener('change', callback);
}

export function ContextDrawer({ title, children, defaultOpen = false, open: controlled, onOpenChange }) {
  const mobile = useSyncExternalStore(subscribe, () => compact().matches, () => true);
  const [choice, setLocal] = useState(null);
  const open = controlled ?? choice ?? (!mobile && defaultOpen);
  function setChoice(value) {
    setLocal(value);
    onOpenChange?.(value);
  }
  const close = () => setChoice(false);
  const content = <>
    <button type="button" className="icon-button drawer-close" onClick={close} aria-label="Close context"><X size={18}/></button>
    <div className="drawer-content">{children}</div>
  </>;
  return <>
    <button className="button button-secondary context-trigger" aria-expanded={open} type="button" onClick={() => setChoice(!open)}>
      <PanelRight size={16}/>{title}
    </button>
    {!open && <button className="edge" type="button" aria-label={`Open ${title}`} onClick={() => setChoice(true)}><ChevronLeft size={16}/>{title}</button>}
    {mobile ? <Dialog open={open} title={title} onClose={close} className="context-panel">{content}</Dialog>
      : open && <aside className="context-panel" aria-label={title}><h2>{title}</h2>{content}</aside>}
  </>;
}

export function PageHeader({ title, description, actions, children }) {
  return <header className="page-header">
    <div><h1>{title}</h1>{description && <p>{description}</p>}</div>
    <div className="page-actions">{actions}{children}</div>
  </header>;
}
