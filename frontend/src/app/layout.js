import '@fontsource-variable/inter/index.css';
import './globals.css';
import { AuthProvider } from '@/context/auth-context';
import { ToastProvider } from '@/context/toast-context';
import { StoreProvider } from '@/store/provider';

export const metadata = {
  title: { default: 'MedCodeAI', template: '%s · MedCodeAI' },
  description: 'Medical coding and claim validation workspace.',
};

const theme = `try{const t=localStorage.getItem('medcode-theme');if(['light','dark','system'].includes(t))document.documentElement.dataset.theme=t}catch{}`;

export default function RootLayout({ children }) {
  return <html lang="en" suppressHydrationWarning>
    <head><script dangerouslySetInnerHTML={{ __html: theme }} /></head>
    <body><StoreProvider><AuthProvider><ToastProvider>{children}</ToastProvider></AuthProvider></StoreProvider></body>
  </html>;
}
