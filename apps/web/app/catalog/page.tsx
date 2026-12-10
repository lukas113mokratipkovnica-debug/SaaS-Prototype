'use client';

import { CatalogPage } from '@saas/contracts';
import { useQuery } from '@tanstack/react-query';
import { ApiError, request } from '../../lib/api';

export default function CatalogRoute() {
  const catalog = useQuery({
    queryKey: ['catalog-modules'],
    queryFn: () => request('GET', '/v1/catalog/modules', CatalogPage),
  });

  return (
    <section aria-labelledby="catalog-title">
      <h1 id="catalog-title" className="text-2xl font-semibold">
        Module catalog
      </h1>
      <p className="mt-2 text-slate-700">Modules you can add to a workspace. Only available modules are listed.</p>
      {catalog.isPending && (
        <p role="status" className="mt-6">
          Loading modules…
        </p>
      )}
      {catalog.error && (
        <p role="alert" className="mt-6 text-red-700">
          {catalog.error instanceof ApiError && catalog.error.status === 401
            ? 'Sign in to see the module catalog.'
            : 'The module catalog could not be loaded.'}
        </p>
      )}
      {catalog.data && (
        <div className="mt-6 overflow-x-auto rounded border border-slate-200 bg-white">
          <table className="min-w-full text-left text-sm">
            <caption className="sr-only">Available modules</caption>
            <thead className="bg-slate-100">
              <tr>
                <th scope="col" className="px-4 py-2 font-medium">
                  Module
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Category
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Kind
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Version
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
          {catalog.data.items.length === 0 && <p className="p-4 text-slate-700">No modules are available yet.</p>}
        </div>
      )}
    </section>
  );
}
