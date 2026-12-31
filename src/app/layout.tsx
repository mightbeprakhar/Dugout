import type { Metadata, Viewport } from 'next';
import '@fontsource/rajdhani/500.css';
import '@fontsource/rajdhani/600.css';
import '@fontsource/rajdhani/700.css';
import './globals.css';

export const metadata: Metadata = {
  title: 'Dugout · IPL auction night',
  description: 'Run the IPL 2027 auction with friends against nine AI franchises. Bid live from any phone or laptop.',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#070b26',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
