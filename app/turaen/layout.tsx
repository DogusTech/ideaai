import type { Metadata, Viewport } from 'next';

export const metadata: Metadata = {
  title: 'Turaen — Local-first autonomous engineering workspace',
  description:
    'Turaen is a local-first autonomous engineering workspace. Run real terminal commands, edit files, and queue overnight work on your own machine — with zero egress.',
  alternates: { canonical: '/turaen' },
  openGraph: {
    type: 'website',
    title: 'Turaen — Local-first autonomous engineering workspace',
    description:
      'A local-first autonomous engineering workspace: real terminal, real files, overnight Night Shift execution with zero egress.',
    siteName: 'Turaen',
  },
  robots: { index: true, follow: true },
};

// The Turaen landing page is intentionally light-mode only.
export const viewport: Viewport = {
  colorScheme: 'light',
  themeColor: '#ffffff',
};

export default function TuraenLandingLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <div className="turaen-landing">{children}</div>;
}
