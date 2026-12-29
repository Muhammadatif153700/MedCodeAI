import '@fontsource-variable/inter/index.css';
import './globals.css';
import { AuthProvider } from '@/context/auth-context';
import { ToastProvider } from '@/context/toast-context';
import { StoreProvider } from '@/store/provider';
import { site } from '@/config/site';

export const metadata = {
  metadataBase: new URL(site.url),
  title: { default: 'MedCodeAI · AI-Assisted Medical Coding and Claims', template: '%s · MedCodeAI' },
  description: site.description,
  openGraph: {
    title: 'MedCodeAI · Intelligent Coding. Confident Claims.',
    description: site.description,
    siteName: site.name,
    url: '/',
    type: 'website',
    locale: 'en_US',
  },
};

const theme = `try{const t=localStorage.getItem('medcode-theme');if(['light','dark','system'].includes(t))document.documentElement.dataset.theme=t}catch{}`;

export default function RootLayout({ children }) {
  return <html lang="en" data-scroll-behavior="smooth" suppressHydrationWarning>
    <head><script dangerouslySetInnerHTML={{ __html: theme }} /></head>
    <body><StoreProvider><AuthProvider><ToastProvider>{children}</ToastProvider></AuthProvider></StoreProvider></body>
  </html>;
}
