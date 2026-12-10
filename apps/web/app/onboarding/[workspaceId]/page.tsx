'use client';

import { ProvisioningStatusResponse } from '@saas/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ApiError, isWorkspaceId, request } from '../../../lib/api';
import { messages, stepLabel } from '../../../lib/messages';

const t = messages.provisioning;

export default function ProvisioningStatusPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const client = useQueryClient();
  const key = ['provisioning', workspaceId];
  const valid = isWorkspaceId(workspaceId);

  const status = useQuery({
    queryKey: key,
    queryFn: () => request('GET', `/v1/provisioning/workspaces/${workspaceId}`, ProvisioningStatusResponse),
    enabled: valid,
    // Poll only while the run is in progress.
    refetchInterval: (query) => (query.state.data?.status === 'running' ? 1000 : false),
  });

  const retry = useMutation({
    mutationFn: () => request('POST', `/v1/provisioning/workspaces/${workspaceId}/retry`, ProvisioningStatusResponse),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: key });
    },
  });

  if (!valid) {
    return (
      <p role="alert" className="text-red-700">
        {t.notFound}
      </p>
    );
  }
  if (status.isPending) return <p role="status">{t.loading}</p>;
  if (status.error) {
    const message = status.error instanceof ApiError && status.error.status === 404 ? t.notFound : t.loadFailed;
    return (
      <p role="alert" className="text-red-700">
        {message}
      </p>
    );
  }

  const run = status.data;
  const label = run.status === 'succeeded' ? t.ready : run.status === 'failed' ? t.failed : t.running;

  return (
    <section aria-labelledby="status-title" className="max-w-xl">
      <h1 id="status-title" className="text-2xl font-semibold">
        {t.title}
      </h1>
      <p role="status" aria-live="polite" className="mt-4 text-lg">
        {label}
      </p>
      <p className="mt-2 text-sm text-slate-600">{t.attempts(run.attempts)}</p>
      <ol className="mt-4 list-decimal space-y-1 pl-6 text-sm">
        {run.completedSteps.map((step) => (
          <li key={step}>{stepLabel(step)}</li>
        ))}
      </ol>
      {run.status === 'failed' && (
        <div className="mt-6">
          <p role="alert" className="text-red-700">
            {t.stoppedAt(run.failedStep ? stepLabel(run.failedStep) : t.unknownStep)}
          </p>
          <button
            type="button"
            onClick={() => {
              retry.mutate();
            }}
            disabled={retry.isPending}
            className="mt-3 rounded bg-slate-900 px-4 py-2 text-white hover:bg-slate-700 disabled:opacity-50"
          >
            {retry.isPending ? t.retrying : t.retry}
          </button>
          {retry.error && (
            <p role="alert" className="mt-2 text-red-700">
              {retry.error instanceof ApiError ? retry.error.message : t.retryFailed}
            </p>
          )}
        </div>
      )}
      {run.status === 'succeeded' && (
        <Link href={`/workspaces/${workspaceId}/modules`} className="mt-6 inline-block underline">
          {t.manageModules}
        </Link>
      )}
    </section>
  );
}
