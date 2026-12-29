import { ImageResponse } from 'next/og';
import { site } from '@/config/site';
import { BrandSymbol } from '@/components/layout/brand';

export const alt = 'MedCodeAI — Intelligent Coding. Confident Claims.';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';
export const dynamic = 'force-static';

export default function OpenGraphImage() {
  return new ImageResponse(
    <div style={{
      width: '100%', height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'center',
      padding: '86px', background: 'linear-gradient(120deg, #090f24, #102646 56%, #064d4c)', color: '#edfaff',
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 16, color: '#69efdc', fontSize: 26 }}>
        <BrandSymbol size={42} /> CLINICAL CODING INTELLIGENCE
      </div>
      <div style={{ fontSize: 108, fontWeight: 800, letterSpacing: -6 }}>MedCodeAI</div>
      <div style={{ fontSize: 42, color: '#b8e8ff' }}>{site.tagline}</div>
      <svg width="912" height="78" viewBox="0 0 912 78" style={{ marginTop: 34 }} fill="none">
        <path d="M0 40H340l16-8 16 8h40l16 20 21-46 18 61 17-35h40l15-9 16 9H912" stroke="#38dcc8" strokeWidth="3" />
      </svg>
      <div style={{ fontSize: 23, color: '#c1d2e8', marginTop: 20 }}>Air University Islamabad · Academic demonstration</div>
    </div>, size,
  );
}
