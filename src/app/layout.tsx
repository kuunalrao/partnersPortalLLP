import type { Metadata, Viewport } from 'next';
import './globals.css';
import { ThemeProvider } from '@/context/ThemeContext';
import { AuthProvider } from '@/context/AuthContext';

export const metadata: Metadata = {
  title: 'AUTOWORKFLOW Partner Portal | partners.autoworkflow.in',
  description:
    'Official Partner & Referral Operations Portal for DHHANASHRI AUTOWORKFLOW LLP (LLPIN: ACL-3502).',
  manifest: '/manifest.json',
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
    <html lang="en" suppressHydrationWarning>
      <body className="min-h-screen bg-canvas text-navy antialiased">
        <ThemeProvider>
          <AuthProvider>{children}</AuthProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
