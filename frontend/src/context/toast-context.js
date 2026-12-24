'use client';

import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';

const ToastContext = createContext(null);
export function ToastProvider({ children }) {
  const [messages, setMessages] = useState([]);
  const sequence = useRef(0);
  const timers = useRef(new Map());
  useEffect(() => {
    const active = timers.current;
    return () => active.forEach(clearTimeout);
  }, []);
  function dismiss(id) {
    clearTimeout(timers.current.get(id));
    timers.current.delete(id);
    setMessages(current => current.filter(message => message.id !== id));
  }
  function notify(text, tone = 'neutral') {
    const id = ++sequence.current;
    setMessages(current => [...current, { id, text, tone }]);
    if (tone !== 'danger') timers.current.set(id, setTimeout(() => dismiss(id), 6000));
  }
  return <ToastContext.Provider value={notify}>
    {children}
    <div className="toast-stack" aria-label="Notifications">
      {messages.map(({ id, text, tone }) => <div className={`toast toast-${tone}`} key={id}>
        <span role={tone === 'danger' ? 'alert' : 'status'}>{text}</span>
        <button type="button" className="icon-button" onClick={() => dismiss(id)} aria-label="Dismiss notification"><X size={16} /></button>
      </div>)}
    </div>
  </ToastContext.Provider>;
}
export const useToast = () => useContext(ToastContext);
