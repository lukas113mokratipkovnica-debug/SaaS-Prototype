'use client';

import { ProvisioningStatusResponse } from '@saas/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ApiError, request } from '../../../lib/api';

export default function ProvisioningStatusPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const client = useQueryClient();
  const key = ['provisioning', workspaceId];

  const status = useQuery({
    queryKey: key,
    queryFn: () => request('GET', `/v1/provisioning/workspaces/${workspaceId}`, ProvisioningStatusResponse),
    // Poll only while the run is in progress.
    refetchInterval: (query) => (query.state.data?.status === 'running' ? 1000 : false),
  });

  const retry = useMutation({
    mutationFn: () => request('POST', `/v1/provisioning/workspaces/${workspaceId}/retry`, ProvisioningStatusResponse),
    onSuccess: () => client.invalidateQueries({ queryKey: key }),
  });

  if (status.isPending) return <p role="status">Checking provisioning…</p>;
  if (status.error) {
    const message =
      status.error instanceof ApiError && status.error.status === 404
        ? 'This workspace was not found.'
        : 'The provisioning status could not be loaded.';
    return (
      <p role="alert" className="text-red-700">
        {message}
      </p>
    );
  }

  const run = status.data;
  const label =
    run.status === 'succeeded' ? 'Ready' : run.status === 'failed' ? 'Setup failed' : 'Setting up your workspace…';

  return (
    <section aria-labelledby="status-title" className="max-w-xl">
      <h1 id="status-title" className="text-2xl font-semibold">
        Workspace setup
      </h1>
      <p role="status" aria-live="polite" className="mt-4 text-lg">
        {label}
      </p>
      <p className="mt-2 text-sm text-slate-600">Attempts used: {run.attempts}</p>
      <ol className="mt-4 list-decimal space-y-1 pl-6 text-sm">
        {run.completedSteps.map((step) => (
          <li key={step}>{step.replaceAll('_', ' ')}</li>
        ))}
      </ol>
      {run.status === 'failed' && (
        <div className="mt-6">
          <p role="alert" className="text-red-700">
            Setup stopped at “{run.failedStep?.replaceAll('_', ' ') ?? 'an unknown step'}”. You can retry it.
          </p>
          <button
            type="button"
            onClick={() => retry.mutate()}
            disabled={retry.isPending}
            className="mt-3 rounded bg-slate-900 px-4 py-2 text-white hover:bg-slate-700 disabled:opacity-50"
          >
            {retry.isPending ? 'Retrying…' : 'Retry setup'}
          </button>
          {retry.error instanceof ApiError && (
            <p role="alert" className="mt-2 text-red-700">
              {retry.error.message}
            </p>
          )}
        </div>
      )}
      {run.status === 'succeeded' && (
        <Link href={`/workspaces/${workspaceId}/modules`} className="mt-6 inline-block underline">
          Manage the workspace modules
        </Link>
      )}
    </section>
  );
}
