import type { CatalogInput, TaxonomyNodeInput } from '@saas/modules';
import { TAXONOMY_ROOTS } from '@saas/modules';
import { MANIFEST as BOOKING } from '@saas/mod-booking';
import { MANIFEST as CATALOGUE } from '@saas/mod-catalog';
import { MANIFEST as CUSTOMERS } from '@saas/mod-customer-profiles';
import { MANIFEST as INVENTORY } from '@saas/mod-inventory';
import { MANIFEST as ORDERS } from '@saas/mod-orders';
import { MANIFEST as STAFF } from '@saas/mod-staff';
import { MANIFEST as TASKS } from '@saas/mod-tasks';
import { MANIFEST as WEBCHAT } from '@saas/mod-webchat';

/**
 * Composition root of the first-party catalog (ADR-0020 §3). `pnpm run registry:sync` registers
 * exactly what is listed here. Adding a module means adding its package and one import in
 * `modules`; no core registry code changes. The catalog has no size limit (ADR-0011).
 *
 * Current content: the taxonomy roots, the capability nodes the eight F3 modules provide, and the
 * eight F3 module manifests (status `in_development`: they have code and domain tests, but no
 * install/upgrade/disable/migration/recovery evidence yet). There are no plans and no templates:
 * they are Founder and product decisions (OD-1). The taxonomy research seed and templates follow
 * in slice 7 (docs/plans/f2/PLAN.md).
 */
const capability = (key: string, label: string, description: string): TaxonomyNodeInput => ({
  key,
  kind: 'capability',
  label,
  description,
});

/** Capability nodes, parents before children. */
export const CAPABILITY_NODES: readonly TaxonomyNodeInput[] = [
  capability('capability.commerce', 'Commerce', 'Selling products and services to customers.'),
  capability('capability.commerce.catalogue', 'Catalogue', 'Products and services with prices.'),
  capability('capability.commerce.orders', 'Orders', 'Customer orders from submission to fulfilment.'),
  capability('capability.customers', 'Customers', 'Knowing and serving the people a business works for.'),
  capability('capability.customers.profiles', 'Customer profiles', 'Contact details, consent and notes.'),
  capability('capability.operations', 'Operations', 'Running the daily work of a business.'),
  capability('capability.operations.stock', 'Stock', 'Stock levels with an immutable movement ledger.'),
  capability('capability.operations.tasks', 'Tasks', 'Operational to-dos assigned to the team.'),
  capability('capability.scheduling', 'Scheduling', 'Time-based resources and appointments.'),
  capability('capability.scheduling.reservations', 'Reservations', 'Availability, bookings and reminders.'),
  capability('capability.workforce', 'Workforce', 'The people who work in a business.'),
  capability('capability.workforce.employees', 'Employees', 'Employee records and the team shift roster.'),
  capability('capability.communication', 'Communication', 'Talking with customers.'),
  capability('capability.communication.web-chat', 'Web chat', 'Customer chat intake and handoff to staff.'),
];

export const CATALOG: CatalogInput = {
  taxonomy: [...TAXONOMY_ROOTS, ...CAPABILITY_NODES],
  modules: [CUSTOMERS, INVENTORY, CATALOGUE, ORDERS, BOOKING, STAFF, TASKS, WEBCHAT],
  templates: [],
};
