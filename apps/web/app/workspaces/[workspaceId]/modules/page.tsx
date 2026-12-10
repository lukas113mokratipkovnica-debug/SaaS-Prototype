'use client';

import {
  CatalogPage,
  ConfigureModuleResponse,
  InstallModulesResponse,
  ModuleStateResponse,
  UpgradeModuleResponse,
  WorkspaceModulesPage,
  WorkspaceResponse,
} from '@saas/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import type { z } from 'zod';
import { ApiError, isWorkspaceId, moduleSegment, request } from '../../../../lib/api';
import { messages } from '../../../../lib/messages';

const t = messages.modules;

type Installed = z.output<typeof WorkspaceModulesPage>['items'][number];
type Command =
  | { kind: 'install'; moduleId: string }
  | { kind: 'state'; moduleId: string; action: 'enable' | 'disable' | 'retire' }
  | { kind: 'upgrade'; moduleId: string; toVersion: string }
  | { kind: 'configure'; moduleId: string; overrides: Record<string, unknown> };

/** `major.minor.patch` as numbers; a pre-release or malformed version is never offered as an upgrade. */
function release(version: string): [number, number, number] | null {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

/** The catalog version, when it is a newer release of the same major (the server refuses anything else). */
function upgradeTarget(installed: string, offered: string | undefined): string | null {
  if (!offered) return null;
  const from = release(installed);
  const to = release(offered);
  if (!from || !to || from[0] !== to[0]) return null;
  const newer = to[1] > from[1] || (to[1] === from[1] && to[2] > from[2]);
  return newer ? offered : null;
}

const button = 'rounded border border-slate-400 px-3 py-1 hover:bg-slate-100 disabled:opacity-50';

export default function WorkspaceModulesRoute() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const client = useQueryClient();
  const key = ['workspace-modules', workspaceId];
  const [notice, setNotice] = useState<string | null>(null);
  const [retiring, setRetiring] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const valid = isWorkspaceId(workspaceId);

  const workspace = useQuery({
    queryKey: ['workspace', workspaceId],
    queryFn: () => request('GET', `/v1/workspaces/${workspaceId}`, WorkspaceResponse),
    enabled: valid,
  });
  // The UI only hides what the server would refuse; the server checks the role on every command.
  const canManage = workspace.data?.access.kind === 'member' && workspace.data.access.role === 'owner';

  const modules = useQuery({
    queryKey: key,
    queryFn: () => request('GET', `/v1/workspaces/${workspaceId}/modules`, WorkspaceModulesPage),
    enabled: valid,
  });

  const catalog = useQuery({
    queryKey: ['catalog'],
    queryFn: () => request('GET', '/v1/catalog/modules', CatalogPage),
    enabled: canManage,
  });

  const change = useMutation({
    mutationFn: async (command: Command): Promise<string> => {
      const base = `/v1/workspaces/${workspaceId}/modules`;
      switch (command.kind) {
        case 'install': {
          const result = await request('POST', `${base}/install`, InstallModulesResponse, {
            body: { modules: [{ module: command.moduleId }] },
          });
          return t.installed(result.changed);
        }
        case 'state': {
          const result = await request(
            'POST',
            `${base}/${moduleSegment(command.moduleId)}/${command.action}`,
            ModuleStateResponse,
          );
          return t.changed(result.module, result.status);
        }
        case 'upgrade': {
          const result = await request(
            'POST',
            `${base}/${moduleSegment(command.moduleId)}/upgrade`,
            UpgradeModuleResponse,
            {
              body: { toVersion: command.toVersion },
            },
          );
          return t.upgraded(result.module, result.version, result.removedOverrides);
        }
        case 'configure': {
          const result = await request(
            'PUT',
            `${base}/${moduleSegment(command.moduleId)}/configuration`,
            ConfigureModuleResponse,
            {
              body: { overrides: command.overrides },
            },
          );
          return t.configured(result.module);
        }
      }
    },
    onMutate: () => {
      setNotice(null);
    },
    onSuccess: (text, command) => {
      setNotice(text);
      setRetiring(null);
      if (command.kind === 'configure') setEditing(null);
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
  if (modules.isPending || workspace.isPending) return <p role="status">{t.loading}</p>;
  if (modules.error || workspace.error) {
    const error = modules.error ?? workspace.error;
    const message = error instanceof ApiError && error.status === 404 ? t.notFound : t.loadFailed;
    return (
      <p role="alert" className="text-red-700">
        {message}
      </p>
    );
  }

  const items = modules.data.items;
  const offered = new Map((catalog.data?.items ?? []).map((m) => [m.moduleId, m.version]));
  const present = new Set(items.filter((m) => m.status !== 'retired').map((m) => m.moduleId));
  const installable = (catalog.data?.items ?? []).filter((m) => !present.has(m.moduleId));
  const editingItem = items.find((m) => m.moduleId === editing);

  return (
    <section aria-labelledby="modules-title">
      <h1 id="modules-title" className="text-2xl font-semibold">
        {t.title}
      </h1>
      <p className="mt-2 text-slate-700">{t.intro}</p>
      {!canManage && <p className="mt-2 text-slate-700">{t.readOnly}</p>}
      {change.error && (
        <p role="alert" className="mt-4 text-red-700">
          {change.error instanceof ApiError ? change.error.message : t.changeFailed}
        </p>
      )}
      {notice && (
        <p role="status" className="mt-4 text-green-800">
          {notice}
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
            {items.map((m) => (
              <ModuleRow
                key={m.moduleId}
                item={m}
                canManage={canManage}
                busy={change.isPending}
                upgradeTo={upgradeTarget(m.version, offered.get(m.moduleId))}
                retiring={retiring === m.moduleId}
                onCommand={(command) => {
                  change.mutate(command);
                }}
                onRetire={(moduleId) => {
                  setRetiring(moduleId);
                }}
                onEdit={(moduleId) => {
                  setEditing(moduleId);
                }}
              />
            ))}
          </tbody>
        </table>
        {items.length === 0 && <p className="p-4 text-slate-700">{t.empty}</p>}
      </div>

      {canManage && editingItem && (
        <ConfigEditor
          key={editingItem.moduleId}
          item={editingItem}
          busy={change.isPending}
          onSave={(overrides) => {
            change.mutate({ kind: 'configure', moduleId: editingItem.moduleId, overrides });
          }}
          onClose={() => {
            setEditing(null);
          }}
        />
      )}

      {canManage && (
        <InstallForm
          loading={catalog.isPending}
          failed={catalog.isError}
          options={installable.map((m) => ({ moduleId: m.moduleId, name: m.name, version: m.version }))}
          busy={change.isPending}
          onInstall={(moduleId) => {
            change.mutate({ kind: 'install', moduleId });
          }}
        />
      )}
    </section>
  );
}

function ModuleRow(props: {
  item: Installed;
  canManage: boolean;
  busy: boolean;
  upgradeTo: string | null;
  retiring: boolean;
  onCommand: (command: Command) => void;
  onRetire: (moduleId: string | null) => void;
  onEdit: (moduleId: string) => void;
}) {
  const { item: m, canManage, busy } = props;
  const toggle = m.status === 'active' ? 'disable' : m.status === 'disabled' ? 'enable' : null;
  const live = m.status !== 'retired';
  return (
    <tr className="border-t border-slate-200 align-top">
      <td className="px-4 py-2 font-mono text-xs">{m.moduleId}</td>
      <td className="px-4 py-2">{m.version}</td>
      <td className="px-4 py-2">{m.status}</td>
      <td className="px-4 py-2 text-right">
        {canManage && live && !props.retiring && (
          <div className="flex flex-wrap justify-end gap-2">
            {toggle && (
              <button
                type="button"
                className={button}
                disabled={busy}
                onClick={() => {
                  props.onCommand({ kind: 'state', moduleId: m.moduleId, action: toggle });
                }}
              >
                {toggle === 'disable' ? t.disable : t.enable} <span className="sr-only">{m.moduleId}</span>
              </button>
            )}
            {props.upgradeTo && (
              <button
                type="button"
                className={button}
                disabled={busy}
                onClick={() => {
                  if (props.upgradeTo)
                    props.onCommand({ kind: 'upgrade', moduleId: m.moduleId, toVersion: props.upgradeTo });
                }}
              >
                {t.upgrade(props.upgradeTo)} <span className="sr-only">{m.moduleId}</span>
              </button>
            )}
            <button
              type="button"
              className={button}
              disabled={busy}
              onClick={() => {
                props.onEdit(m.moduleId);
              }}
            >
              {t.configure} <span className="sr-only">{m.moduleId}</span>
            </button>
            <button
              type="button"
              className={button}
              disabled={busy}
              onClick={() => {
                props.onRetire(m.moduleId);
              }}
            >
              {t.retire} <span className="sr-only">{m.moduleId}</span>
            </button>
          </div>
        )}
        {canManage && props.retiring && (
          <div role="group" aria-label={t.retireConfirm(m.moduleId)} className="flex flex-col items-end gap-2">
            <p className="max-w-sm text-left">{t.retireConfirm(m.moduleId)}</p>
            <div className="flex gap-2">
              <button
                type="button"
                className="rounded bg-red-700 px-3 py-1 text-white hover:bg-red-800 disabled:opacity-50"
                disabled={busy}
                onClick={() => {
                  props.onCommand({ kind: 'state', moduleId: m.moduleId, action: 'retire' });
                }}
              >
                {t.retireYes}
              </button>
              {/* Focus lands on the safe choice first. */}
              <button
                type="button"
                className={button}
                autoFocus
                onClick={() => {
                  props.onRetire(null);
                }}
              >
                {t.retireNo}
              </button>
            </div>
          </div>
        )}
      </td>
    </tr>
  );
}

function ConfigEditor(props: {
  item: Installed;
  busy: boolean;
  onSave: (overrides: Record<string, unknown>) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState(() => JSON.stringify(props.item.config ?? {}, null, 2));
  const [invalid, setInvalid] = useState(false);
  const id = `config-${props.item.moduleId}`;
  return (
    <section aria-labelledby={`${id}-title`} className="mt-6 rounded border border-slate-200 bg-white p-4">
      <h2 id={`${id}-title`} className="text-lg font-semibold">
        {t.configureTitle(props.item.moduleId)}
      </h2>
      <label htmlFor={id} className="mt-2 block text-slate-700">
        {t.configureHelp}
      </label>
      <textarea
        id={id}
        value={text}
        rows={8}
        spellCheck={false}
        aria-invalid={invalid}
        aria-describedby={invalid ? `${id}-error` : undefined}
        onChange={(event) => {
          setText(event.target.value);
          setInvalid(false);
        }}
        className="mt-2 w-full rounded border border-slate-400 p-2 font-mono text-xs"
      />
      {invalid && (
        <p id={`${id}-error`} role="alert" className="mt-2 text-red-700">
          {t.configureInvalid}
        </p>
      )}
      <div className="mt-2 flex gap-2">
        <button
          type="button"
          className={button}
          disabled={props.busy}
          onClick={() => {
            let value: unknown;
            try {
              value = JSON.parse(text);
            } catch {
              value = null;
            }
            if (typeof value !== 'object' || value === null || Array.isArray(value)) {
              setInvalid(true);
              return;
            }
            props.onSave(value as Record<string, unknown>);
          }}
        >
          {t.configureSave}
        </button>
        <button type="button" className={button} onClick={props.onClose}>
          {t.configureCancel}
        </button>
      </div>
    </section>
  );
}

function InstallForm(props: {
  loading: boolean;
  failed: boolean;
  options: { moduleId: string; name: string; version: string }[];
  busy: boolean;
  onInstall: (moduleId: string) => void;
}) {
  const [choice, setChoice] = useState('');
  return (
    <section aria-labelledby="install-title" className="mt-8">
      <h2 id="install-title" className="text-lg font-semibold">
        {t.installTitle}
      </h2>
      {props.loading && <p role="status">{t.loading}</p>}
      {props.failed && (
        <p role="alert" className="text-red-700">
          {t.catalogFailed}
        </p>
      )}
      {!props.loading && !props.failed && props.options.length === 0 && (
        <p className="text-slate-700">{t.installNone}</p>
      )}
      {!props.loading && !props.failed && props.options.length > 0 && (
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <label className="flex flex-col">
            <span>{t.installLabel}</span>
            <select
              value={choice}
              onChange={(event) => {
                setChoice(event.target.value);
              }}
              className="rounded border border-slate-400 px-2 py-1"
            >
              <option value="">{t.installChoose}</option>
              {props.options.map((o) => (
                <option key={o.moduleId} value={o.moduleId}>
                  {o.name} ({o.version})
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className={button}
            disabled={props.busy || choice === ''}
            onClick={() => {
              props.onInstall(choice);
              setChoice('');
            }}
          >
            {t.install}
          </button>
        </div>
      )}
    </section>
  );
}
