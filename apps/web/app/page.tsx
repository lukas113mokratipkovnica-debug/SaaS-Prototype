'use client';

import { MeResponse } from '@saas/contracts';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { ApiError, request } from '../lib/api';

export default function HomePage() {
  const me = useQuery({
    queryKey: ['me'],
    queryFn: () => request('GET', '/v1/me', MeResponse),
    retry: false,
  });

  if (me.isPending) return <p role="status">Loading your account…</p>;

  if (me.error instanceof ApiError && me.error.status === 401) {
    return (
      <section aria-labelledby="welcome">
        <h1 id="welcome" className="text-2xl font-semibold">
          Sign in to SaaS Prototype
        </h1>
        <p className="mt-2 text-slate-700">Use your organization account to continue.</p>
        <a
          href="/v1/auth/login"
          className="mt-4 inline-block rounded bg-slate-900 px-4 py-2 text-white hover:bg-slate-700"
        >
          Sign in
        </a>
      </section>
    );
  }

  if (me.error)
    return (
      <p role="alert" className="text-red-700">
        The account could not be loaded. Try again.
      </p>
    );

  return (
    <section aria-labelledby="welcome">
      <h1 id="welcome" className="text-2xl font-semibold">
        Welcome, {me.data.user.displayName}
      </h1>
      <p className="mt-2 text-slate-700">Create a workspace from a template, then choose its modules.</p>
      <ul className="mt-6 list-disc space-y-2 pl-6">
        <li>
          <Link className="underline" href="/onboarding">
            Set up a new workspace
          </Link>
        </li>
        <li>
          <Link className="underline" href="/catalog">
            Browse available modules
          </Link>
        </li>
      </ul>
    </section>
  );
}
