'use client';

import { WorkspaceModulesPage, ModuleStateResponse } from '@saas/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams } from 'next/navigation';
import { ApiError, request } from '../../../../lib/api';
import { messages } from '../../../../lib/messages';

const t = messages.modules;

export default function WorkspaceModulesRoute() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const client = useQueryClient();
  const key = ['workspace-modules', workspaceId];

  const modules = useQuery({
    queryKey: key,
    queryFn: () => request('GET', `/v1/workspaces/${workspaceId}/modules`, WorkspaceModulesPage),
  });

  const change = useMutation({
    mutationFn: (input: { moduleId: string; action: 'enable' | 'disable' }) =>
      request('POST', `/v1/workspaces/${workspaceId}/modules/${input.moduleId}/${input.action}`, ModuleStateResponse),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: key });
    },
  });

  if (modules.isPending) return <p role="status">{t.loading}</p>;
  if (modules.error) {
    const message = modules.error instanceof ApiError && modules.error.status === 404 ? t.notFound : t.loadFailed;
    return (
      <p role="alert" className="text-red-700">
        {message}
      </p>
    );
  }

  return (
    <section aria-labelledby="modules-title">
      <h1 id="modules-title" className="text-2xl font-semibold">
        {t.title}
      </h1>
      <p className="mt-2 text-slate-700">{t.intro}</p>
      {change.error && (
        <p role="alert" className="mt-4 text-red-700">
          {change.error instanceof ApiError ? change.error.message : t.changeFailed}
        </p>
      )}
      <div className="mt-6 overflow-x-auto rounded border border-slate-200 bg-white">
        <table className="min-w-full text-left text-sm">
          <caption className="sr-only">{t.caption}</caption>
          <thead className="bg-slate-100">
            <tr>
              <th scope="col" className="px-4 py-2 font-medium">
                {t.columnModule}
              </th>
              <th scope="col" className="px-4 py-2 font-medium">
                {t.columnVersion}
              </th>
              <th scope="col" className="px-4 py-2 font-medium">
                {t.columnStatus}
              </th>
              <th scope="col" className="px-4 py-2 font-medium">
                <span className="sr-only">{t.columnAction}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {modules.data.items.map((m) => {
              const action = m.status === 'active' ? 'disable' : m.status === 'disabled' ? 'enable' : null;
              return (
                <tr key={m.moduleId} className="border-t border-slate-200">
                  <td className="px-4 py-2 font-mono text-xs">{m.moduleId}</td>
                  <td className="px-4 py-2">{m.version}</td>
                  <td className="px-4 py-2">{m.status}</td>
                  <td className="px-4 py-2 text-right">
                    {action && (
                      <button
                        type="button"
                        onClick={() => {
                          change.mutate({ moduleId: m.moduleId, action });
                        }}
                        disabled={change.isPending}
                        className="rounded border border-slate-400 px-3 py-1 hover:bg-slate-100 disabled:opacity-50"
                      >
                        {action === 'disable' ? t.disable : t.enable} <span className="sr-only">{m.moduleId}</span>
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {modules.data.items.length === 0 && <p className="p-4 text-slate-700">{t.empty}</p>}
      </div>
    </section>
  );
}
