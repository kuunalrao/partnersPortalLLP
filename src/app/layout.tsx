import type { Metadata, Viewport } from 'next';
import { Inter, Plus_Jakarta_Sans } from 'next/font/google';
import './globals.css';
import { ThemeProvider } from '@/context/ThemeContext';
import { AuthProvider } from '@/context/AuthContext';

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-inter',
  display: 'swap',
});

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ['latin'],
  variable: '--font-jakarta',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'AUTOWORKFLOW™ Partner Portal | partners.autoworkflow.in',
  description:
    'Official Partner & Referral Operations Portal for DHHANASHRI AUTOWORKFLOW LLP (LLPIN: ACL-3502).',
  manifest: '/manifest.json',
  icons: {
    icon: '/logo-mark.png',
    apple: '/logo-mark.png',
  },
};

export const viewport: Viewport = {
  themeColor: '#0F9D58',
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${inter.variable} ${plusJakarta.variable}`} suppressHydrationWarning>
      <body data-accent="emerald" data-theme="light" className="min-h-screen bg-canvas text-navy antialiased">
        <ThemeProvider>
          <AuthProvider>{children}</AuthProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
