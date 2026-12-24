import { Bot } from 'lucide-react';

export function Brand({ caption = 'Clinical workspace' }) {
  return <span className="brand">
    <span className="brand-mark"><Bot size={23} aria-hidden="true" /></span>
    <span><strong>MedCodeAI</strong>{caption && <small>{caption}</small>}</span>
  </span>;
}
