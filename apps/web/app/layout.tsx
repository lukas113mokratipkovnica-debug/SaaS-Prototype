import type { Metadata } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import type { ReactNode } from 'react';
import './globals.css';
import { messages } from '../lib/messages';
import { Providers } from './providers';

export const metadata: Metadata = {
  title: messages.app.name,
  description: messages.app.description,
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Render every page per request, so each one carries the nonce of its own CSP (`proxy.ts`).
  await connection();
  return (
    <html lang="en">
      <body className="min-h-screen bg-slate-50 text-slate-900 antialiased">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:rounded focus:bg-white focus:px-3 focus:py-2 focus:shadow"
        >
          {messages.app.skipToContent}
        </a>
        <header className="border-b border-slate-200 bg-white">
          <nav
            aria-label={messages.app.navLabel}
            className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3"
          >
            <Link href="/" className="font-semibold text-slate-900 hover:underline">
              {messages.app.name}
            </Link>
            <Link href="/onboarding" className="text-slate-700 hover:underline">
              {messages.app.navNewWorkspace}
            </Link>
            <Link href="/catalog" className="text-slate-700 hover:underline">
              {messages.app.navCatalog}
            </Link>
          </nav>
        </header>
        <main id="main" className="mx-auto max-w-5xl px-4 py-8">
          <Providers>{children}</Providers>
        </main>
      </body>
    </html>
  );
}
