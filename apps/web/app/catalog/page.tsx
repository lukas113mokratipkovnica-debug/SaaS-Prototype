'use client';

import { CatalogPage } from '@saas/contracts';
import { useQuery } from '@tanstack/react-query';
import { ApiError, request } from '../../lib/api';
import { messages } from '../../lib/messages';

const t = messages.catalog;

export default function CatalogRoute() {
  const catalog = useQuery({
    queryKey: ['catalog-modules'],
    queryFn: () => request('GET', '/v1/catalog/modules', CatalogPage),
  });

  return (
    <section aria-labelledby="catalog-title">
      <h1 id="catalog-title" className="text-2xl font-semibold">
        {t.title}
      </h1>
      <p className="mt-2 text-slate-700">{t.intro}</p>
      {catalog.isPending && (
        <p role="status" className="mt-6">
          {t.loading}
        </p>
      )}
      {catalog.error && (
        <p role="alert" className="mt-6 text-red-700">
          {catalog.error instanceof ApiError && catalog.error.status === 401 ? t.signIn : t.loadFailed}
        </p>
      )}
      {catalog.data && (
        <div className="mt-6 overflow-x-auto rounded border border-slate-200 bg-white">
          <table className="min-w-full text-left text-sm">
            <caption className="sr-only">{t.caption}</caption>
            <thead className="bg-slate-100">
              <tr>
                <th scope="col" className="px-4 py-2 font-medium">
                  {t.columnModule}
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  {t.columnCategory}
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  {t.columnKind}
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  {t.columnVersion}
                </th>
              </tr>
            </thead>
            <tbody>
              {catalog.data.items.map((m) => (
                <tr key={m.moduleId} className="border-t border-slate-200">
                  <td className="px-4 py-2">{m.name}</td>
                  <td className="px-4 py-2">{m.category}</td>
                  <td className="px-4 py-2">{m.kind}</td>
                  <td className="px-4 py-2">{m.version}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {catalog.data.items.length === 0 && <p className="p-4 text-slate-700">{t.empty}</p>}
        </div>
      )}
    </section>
  );
}
