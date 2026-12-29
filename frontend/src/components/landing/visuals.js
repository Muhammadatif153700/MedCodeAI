export function Pulse({ className = '' }) {
  const trace = 'M0 47H115l12-8 13 8h31l12 17 16-47 13 62 16-32h29l11-9 12 9H480';
  return <svg aria-hidden="true" className={`landing-pulse ${className}`} viewBox="0 0 480 96" fill="none">
    <path d={trace} className="pulse-base" />
    <path d={trace} pathLength="100" className="pulse-trace" />
  </svg>;
}

export function DataNetwork({ className = '' }) {
  return <svg aria-hidden="true" className={`landing-network ${className}`} viewBox="0 0 720 420" fill="none">
    <g stroke="currentColor" opacity=".3">
      <path d="M12 260 103 198l94 64 92-78 118 35 76-61 131 55 98-88M40 96l103 36 54 130 50 95 115-38 45-100 80 95 127-101 62 107M103 198l40-66 146 52 106-97 88 71 86-96 94 22M362 319l138 60 23-54 153-5" />
      <circle cx="197" cy="262" r="12" /><circle cx="483" cy="158" r="16" /><circle cx="614" cy="213" r="10" />
    </g>
    <g fill="currentColor">
      <circle cx="103" cy="198" r="3" /><circle cx="143" cy="132" r="2" /><circle cx="197" cy="262" r="4" />
      <circle cx="289" cy="184" r="3" /><circle cx="407" cy="219" r="3" /><circle cx="483" cy="158" r="4" />
      <circle cx="614" cy="213" r="4" /><circle cx="569" cy="62" r="3" /><circle cx="362" cy="319" r="2" />
      <circle cx="500" cy="379" r="3" /><circle cx="676" cy="320" r="3" /><circle cx="395" cy="87" r="3" />
    </g>
  </svg>;
}
