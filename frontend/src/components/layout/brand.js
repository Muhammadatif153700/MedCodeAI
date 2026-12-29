export function BrandSymbol({ size = 23 }) {
  return <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" fill="none"
    stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M10 5H6a1 1 0 0 0-1 1v5m17-6h4a1 1 0 0 1 1 1v5M10 27H6a1 1 0 0 1-1-1v-5m17 6h4a1 1 0 0 0 1-1v-5" />
    <path d="M5 16h7l2.8-5.8L18 21l2.2-5H27" />
  </svg>;
}

export function Brand({ caption = 'Clinical workspace' }) {
  return <span className="brand">
    <span className="brand-mark"><BrandSymbol /></span>
    <span><strong>MedCodeAI</strong>{caption && <small>{caption}</small>}</span>
  </span>;
}
