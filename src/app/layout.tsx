import type { Metadata, Viewport } from 'next';
import '@fontsource-variable/big-shoulders-display';
import '@fontsource-variable/onest';
import './globals.css';

export const metadata: Metadata = {
  title: 'Dugout · IPL auction night',
  description: 'Run the IPL 2027 auction with friends against nine AI franchises. Bid live from any phone or laptop.',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#110d27',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
