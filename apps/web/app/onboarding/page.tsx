'use client';

import {
  MyWorkspacesResponse,
  OffersPage,
  ProvisionWorkspaceRequest,
  ProvisioningStatusResponse,
} from '@saas/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useMemo, useState, type FormEvent } from 'react';
import { ApiError, newIdempotencyKey, request } from '../../lib/api';

const FIELD = 'mt-1 w-full rounded border border-slate-300 bg-white px-3 py-2';

export default function OnboardingPage() {
  const router = useRouter();
  const workspaces = useQuery({
    queryKey: ['my-workspaces'],
    queryFn: () => request('GET', '/v1/workspaces', MyWorkspacesResponse),
  });
  const offers = useQuery({
    queryKey: ['offers'],
    queryFn: () => request('GET', '/v1/catalog/offers', OffersPage),
  });

  // Only an owner of a tenant can add a workspace to it.
  const ownedTenants = useMemo(() => {
    const seen = new Map<string, string>();
    for (const w of workspaces.data?.items ?? []) {
      if (w.role === 'owner' && !seen.has(w.tenantId)) seen.set(w.tenantId, w.tenantName);
    }
    return [...seen.entries()].map(([tenantId, tenantName]) => ({ tenantId, tenantName }));
  }, [workspaces.data]);

  const [picked, setPicked] = useState<{ tenantId?: string; templateId?: string; planKey?: string }>({});
  const tenantId = picked.tenantId ?? ownedTenants[0]?.tenantId ?? '';
  const templates = offers.data?.templates ?? [];
  const plans = offers.data?.plans ?? [];
  const template = templates.find((t) => t.templateId === (picked.templateId ?? templates[0]?.templateId));
  const planKey = picked.planKey ?? plans[0]?.planKey ?? '';

  const create = useMutation({
    mutationFn: async (fields: { name: string; slug: string }) => {
      // The workspace id is client-generated and unguessable; a repeat resumes the same provisioning run.
      const workspaceId = crypto.randomUUID();
      const body = ProvisionWorkspaceRequest.parse({
        tenantId,
        workspaceId,
        name: fields.name,
        slug: fields.slug,
        planKey,
        templateId: template?.templateId ?? '',
        templateVersion: template?.version ?? '',
      });
      await request('POST', '/v1/provisioning/workspaces', ProvisioningStatusResponse, {
        body,
        idempotencyKey: newIdempotencyKey(),
      });
      return workspaceId;
    },
    onSuccess: (workspaceId) => router.push(`/onboarding/${workspaceId}`),
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    create.mutate({ name: String(form.get('name') ?? ''), slug: String(form.get('slug') ?? '') });
  }

  if (workspaces.isPending || offers.isPending) return <p role="status">Loading…</p>;
  if (workspaces.error instanceof ApiError && workspaces.error.status === 401) {
    return <p role="alert">Sign in to set up a workspace.</p>;
  }
  if (ownedTenants.length === 0) {
    return (
      <section aria-labelledby="onboarding-title">
        <h1 id="onboarding-title" className="text-2xl font-semibold">
          New workspace
        </h1>
        <p role="alert" className="mt-4 text-slate-700">
          Only an organization owner can add a workspace.
        </p>
      </section>
    );
  }

  const errorText =
    create.error instanceof ApiError
      ? create.error.message
      : create.error
        ? 'The workspace could not be created.'
        : null;

  return (
    <section aria-labelledby="onboarding-title" className="max-w-xl">
      <h1 id="onboarding-title" className="text-2xl font-semibold">
        New workspace
      </h1>
      <p className="mt-2 text-slate-700">The workspace is created from a template with its default modules.</p>
      <form onSubmit={submit} className="mt-6 space-y-4" noValidate>
        {ownedTenants.length > 1 && (
          <div>
            <label htmlFor="tenant" className="block text-sm font-medium">
              Organization
            </label>
            <select
              id="tenant"
              value={tenantId}
              onChange={(e) => setPicked({ ...picked, tenantId: e.target.value })}
              className={FIELD}
            >
              {ownedTenants.map((t) => (
                <option key={t.tenantId} value={t.tenantId}>
                  {t.tenantName}
                </option>
              ))}
            </select>
          </div>
        )}
        <div>
          <label htmlFor="name" className="block text-sm font-medium">
            Workspace name
          </label>
          <input id="name" name="name" required maxLength={200} className={FIELD} />
        </div>
        <div>
          <label htmlFor="slug" className="block text-sm font-medium">
            Workspace address (slug)
          </label>
          <input
            id="slug"
            name="slug"
            required
            pattern="[a-z0-9][a-z0-9-]{1,61}[a-z0-9]"
            className={FIELD}
            aria-describedby="slug-help"
          />
          <p id="slug-help" className="mt-1 text-sm text-slate-600">
            Lowercase letters, digits and hyphens.
          </p>
        </div>
        <div>
          <label htmlFor="template" className="block text-sm font-medium">
            Template
          </label>
          <select
            id="template"
            value={template?.templateId ?? ''}
            onChange={(e) => setPicked({ ...picked, templateId: e.target.value })}
            className={FIELD}
          >
            {templates.map((t) => (
              <option key={t.templateId} value={t.templateId}>
                {t.name} ({t.version})
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="plan" className="block text-sm font-medium">
            Plan
          </label>
          <select
            id="plan"
            value={planKey}
            onChange={(e) => setPicked({ ...picked, planKey: e.target.value })}
            className={FIELD}
          >
            {plans.map((p) => (
              <option key={p.planKey} value={p.planKey}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
        {errorText && (
          <p role="alert" className="text-red-700">
            {errorText}
          </p>
        )}
        <button
          type="submit"
          disabled={create.isPending || templates.length === 0 || plans.length === 0}
          className="rounded bg-slate-900 px-4 py-2 text-white hover:bg-slate-700 disabled:opacity-50"
        >
          {create.isPending ? 'Creating…' : 'Create workspace'}
        </button>
      </form>
    </section>
  );
}
