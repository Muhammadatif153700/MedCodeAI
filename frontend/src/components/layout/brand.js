import { Activity } from 'lucide-react';

export function Brand({ caption = 'Clinical workspace' }) {
  return <span className="brand">
    <span className="brand-mark"><Activity size={22} strokeWidth={2.5} aria-hidden="true" /></span>
    <span><strong>MedCode<span>AI</span></strong><small>{caption}</small></span>
  </span>;
}
