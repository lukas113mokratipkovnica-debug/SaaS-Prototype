'use client';

import {
  MyWorkspacesResponse,
  OffersPage,
  ProvisionWorkspaceRequest,
  ProvisioningStatusResponse,
} from '@saas/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useMemo, useRef, useState } from 'react';
import { ApiError, newIdempotencyKey, request } from '../../lib/api';
import { messages } from '../../lib/messages';

const t = messages.onboarding;
const FIELD = 'mt-1 w-full rounded border border-slate-300 bg-white px-3 py-2';

export default function OnboardingPage() {
  const router = useRouter();
  const workspaces = useQuery({
    queryKey: ['my-workspaces'],
    queryFn: () => request('GET', '/v1/workspaces', MyWorkspacesResponse),
  });

  // Only an owner of a tenant can add a workspace to it; the server checks this again.
  const ownedTenants = useMemo(() => {
    const seen = new Map<string, string>();
    for (const w of workspaces.data?.items ?? []) {
      if (w.role === 'owner' && !seen.has(w.tenantId)) seen.set(w.tenantId, w.tenantName);
    }
    return [...seen.entries()].map(([tenantId, tenantName]) => ({ tenantId, tenantName }));
  }, [workspaces.data]);

  const [picked, setPicked] = useState<{ tenantId?: string; templateId?: string; planKey?: string }>({});
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const tenantId = picked.tenantId ?? ownedTenants[0]?.tenantId ?? '';

  // The offers depend on the organization (its subscription decides the plans).
  const offers = useQuery({
    queryKey: ['offers', tenantId],
    queryFn: () => request('GET', `/v1/catalog/offers?tenantId=${encodeURIComponent(tenantId)}`, OffersPage),
    enabled: tenantId !== '',
  });
  const templates = offers.data?.templates ?? [];
  const plans = offers.data?.plans ?? [];
  const template = templates.find((x) => x.templateId === (picked.templateId ?? templates[0]?.templateId));
  const planKey = picked.planKey ?? plans[0]?.planKey ?? '';

  // One workspace id and idempotency key per form content: a repeated click after a lost response
  // resumes the same provisioning run instead of colliding on the slug. Editing the form starts afresh.
  const attempt = useRef<{ signature: string; workspaceId: string; idempotencyKey: string } | null>(null);

  const create = useMutation({
    mutationFn: async () => {
      const signature = JSON.stringify([tenantId, name, slug, planKey, template?.templateId, template?.version]);
      if (attempt.current?.signature !== signature) {
        attempt.current = { signature, workspaceId: crypto.randomUUID(), idempotencyKey: newIdempotencyKey() };
      }
      const { workspaceId, idempotencyKey } = attempt.current;
      const body = ProvisionWorkspaceRequest.parse({
        tenantId,
        workspaceId,
        name,
        slug,
        planKey,
        templateId: template?.templateId ?? '',
        templateVersion: template?.version ?? '',
      });
      await request('POST', '/v1/provisioning/workspaces', ProvisioningStatusResponse, { body, idempotencyKey });
      return workspaceId;
    },
    onSuccess: (workspaceId) => {
      router.push(`/onboarding/${workspaceId}`);
    },
  });

  if (workspaces.isPending) return <p role="status">{t.loading}</p>;
  if (workspaces.error) {
    const signedOut = workspaces.error instanceof ApiError && workspaces.error.status === 401;
    return (
      <p role="alert" className="text-red-700">
        {signedOut ? t.signIn : t.loadFailed}
      </p>
    );
  }
  if (ownedTenants.length === 0) {
    return (
      <section aria-labelledby="onboarding-title">
        <h1 id="onboarding-title" className="text-2xl font-semibold">
          {t.title}
        </h1>
        <p role="alert" className="mt-4 text-slate-700">
          {t.ownersOnly}
        </p>
      </section>
    );
  }
  if (offers.isPending) return <p role="status">{t.loading}</p>;
  if (offers.error) {
    return (
      <p role="alert" className="text-red-700">
        {t.offersFailed}
      </p>
    );
  }

  const noOffers = templates.length === 0 || plans.length === 0;
  // A local validation error (the request contract) or a server refusal, never internals.
  const errorText = create.error instanceof ApiError ? create.error.message : create.error ? t.createFailed : null;

  return (
    <section aria-labelledby="onboarding-title" className="max-w-xl">
      <h1 id="onboarding-title" className="text-2xl font-semibold">
        {t.title}
      </h1>
      <p className="mt-2 text-slate-700">{t.intro}</p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          create.mutate();
        }}
        className="mt-6 space-y-4"
        noValidate
      >
        {ownedTenants.length > 1 && (
          <div>
            <label htmlFor="tenant" className="block text-sm font-medium">
              {t.organization}
            </label>
            <select
              id="tenant"
              value={tenantId}
              onChange={(e) => {
                setPicked({ tenantId: e.target.value });
              }}
              className={FIELD}
            >
              {ownedTenants.map((x) => (
                <option key={x.tenantId} value={x.tenantId}>
                  {x.tenantName}
                </option>
              ))}
            </select>
          </div>
        )}
        <div>
          <label htmlFor="name" className="block text-sm font-medium">
            {t.name}
          </label>
          <input
            id="name"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
            }}
            required
            maxLength={200}
            className={FIELD}
          />
        </div>
        <div>
          <label htmlFor="slug" className="block text-sm font-medium">
            {t.slug}
          </label>
          <input
            id="slug"
            value={slug}
            onChange={(e) => {
              setSlug(e.target.value);
            }}
            required
            pattern="[a-z0-9][a-z0-9-]{1,61}[a-z0-9]"
            className={FIELD}
            aria-describedby="slug-help"
          />
          <p id="slug-help" className="mt-1 text-sm text-slate-600">
            {t.slugHelp}
          </p>
        </div>
        {noOffers ? (
          <p role="alert" className="text-slate-700">
            {t.noOffers}
          </p>
        ) : (
          <>
            <div>
              <label htmlFor="template" className="block text-sm font-medium">
                {t.template}
              </label>
              <select
                id="template"
                value={template?.templateId ?? ''}
                onChange={(e) => {
                  setPicked({ ...picked, templateId: e.target.value });
                }}
                className={FIELD}
              >
                {templates.map((x) => (
                  <option key={x.templateId} value={x.templateId}>
                    {x.name} ({x.version})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="plan" className="block text-sm font-medium">
                {t.plan}
              </label>
              <select
                id="plan"
                value={planKey}
                onChange={(e) => {
                  setPicked({ ...picked, planKey: e.target.value });
                }}
                className={FIELD}
              >
                {plans.map((x) => (
                  <option key={x.planKey} value={x.planKey}>
                    {x.name}
                  </option>
                ))}
              </select>
            </div>
          </>
        )}
        {errorText && (
          <p role="alert" className="text-red-700">
            {errorText}
          </p>
        )}
        <button
          type="submit"
          disabled={create.isPending || noOffers}
          className="rounded bg-slate-900 px-4 py-2 text-white hover:bg-slate-700 disabled:opacity-50"
        >
          {create.isPending ? t.creating : t.create}
        </button>
      </form>
    </section>
  );
}
