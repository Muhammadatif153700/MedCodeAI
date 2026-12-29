'use client';

import { useId, useRef, useState } from 'react';

export function LandingTabs({ label, items, children, variant = '', vertical = false }) {
  const id = useId();
  const tabs = useRef([]);
  const [selected, setSelected] = useState(0);

  function keyboard(event, index) {
    let next;
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = items.length - 1;
    if (event.key === (vertical ? 'ArrowDown' : 'ArrowRight')) next = (index + 1) % items.length;
    if (event.key === (vertical ? 'ArrowUp' : 'ArrowLeft')) next = (index + items.length - 1) % items.length;
    if (next === undefined) return;
    event.preventDefault();
    setSelected(next);
    tabs.current[next]?.focus();
  }

  return <div className={`landing-tabs ${variant}`}>
    <div className="landing-tab-list" role="tablist" aria-label={label} aria-orientation={vertical ? 'vertical' : 'horizontal'}>
      {items.map(({ title, icon: Icon, short, description }, i) => (
        <button type="button" key={title} role="tab" id={`${id}-tab-${i}`} aria-controls={`${id}-panel`}
          ref={element => { tabs.current[i] = element; }} aria-selected={selected === i} tabIndex={selected === i ? 0 : -1}
          onClick={() => setSelected(i)} onKeyDown={event => keyboard(event, i)}>
          {vertical && variant === 'workflow-tabs' && <span className="workflow-number" aria-hidden="true">{String(i + 1).padStart(2, '0')}</span>}
          {Icon && <Icon size={18} aria-hidden="true" />}
          <span>{short || title}</span>
          {variant === 'workflow-tabs' && selected === i && <small className="workflow-inline" aria-hidden="true">{description}</small>}
        </button>
      ))}
    </div>
    <div className="landing-tab-panel" role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-tab-${selected}`} tabIndex={0}>
      <div className="landing-tab-content" key={selected}>{children(items[selected], selected)}</div>
    </div>
  </div>;
}
