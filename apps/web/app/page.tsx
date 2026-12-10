'use client';

import { MeResponse } from '@saas/contracts';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { ApiError, request } from '../lib/api';
import { messages } from '../lib/messages';

const t = messages.home;

export default function HomePage() {
  const me = useQuery({
    queryKey: ['me'],
    queryFn: () => request('GET', '/v1/me', MeResponse),
    retry: false,
  });

  if (me.isPending) return <p role="status">{t.loading}</p>;

  if (me.error instanceof ApiError && me.error.status === 401) {
    return (
      <section aria-labelledby="welcome">
        <h1 id="welcome" className="text-2xl font-semibold">
          {t.signInTitle}
        </h1>
        <p className="mt-2 text-slate-700">{t.signInText}</p>
        <a
          href="/v1/auth/login"
          className="mt-4 inline-block rounded bg-slate-900 px-4 py-2 text-white hover:bg-slate-700"
        >
          {t.signIn}
        </a>
      </section>
    );
  }

  if (me.error)
    return (
      <p role="alert" className="text-red-700">
        {t.loadFailed}
      </p>
    );

  return (
    <section aria-labelledby="welcome">
      <h1 id="welcome" className="text-2xl font-semibold">
        {t.welcome(me.data.user.displayName)}
      </h1>
      <p className="mt-2 text-slate-700">{t.intro}</p>
      <ul className="mt-6 list-disc space-y-2 pl-6">
        <li>
          <Link className="underline" href="/onboarding">
            {t.linkOnboarding}
          </Link>
        </li>
        <li>
          <Link className="underline" href="/catalog">
            {t.linkCatalog}
          </Link>
        </li>
      </ul>
    </section>
  );
}
