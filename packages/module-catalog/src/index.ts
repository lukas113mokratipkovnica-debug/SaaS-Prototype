import type { CatalogInput, TaxonomyNodeInput } from '@saas/modules';
import { TAXONOMY_ROOTS } from '@saas/modules';
import type { IndustryTemplateInput } from '@saas/module-sdk';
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
 * Current content: the taxonomy roots, the capability nodes the eight F3 modules provide, the
 * eight F3 module manifests, two industry nodes and two demo templates. The modules are `tested`:
 * domain tests plus the lifecycle evidence of `tests/integration/f3/catalog-lifecycle.test.ts`
 * (install, disable keeping data, enable, retire and reinstall, stable-plan refusal, isolation
 * under the production gate). `tested` is pre-release: only a plan with the pre-release
 * entitlement may activate them, and tenant discovery never lists them. The Founder left the first
 * industries to the engineers (D-1, FI-0053): appointment-based services and small retail with
 * delivery. A template is never ahead of its modules, so both templates are `tested` too. There are
 * no plans: prices and limits are a Founder and product decision.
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

const industry = (key: string, label: string, description: string): TaxonomyNodeInput => ({
  key,
  kind: 'industry',
  label,
  description,
});

/** Industry nodes, parents before children. The list grows with every industry the platform serves. */
export const INDUSTRY_NODES: readonly TaxonomyNodeInput[] = [
  industry('industry.services', 'Services', 'Businesses that sell their time and skills.'),
  industry(
    'industry.services.appointments',
    'Appointment-based services',
    'Salons, clinics, therapy practices and other businesses that work by appointment.',
  ),
  industry('industry.retail', 'Retail', 'Businesses that sell goods to consumers.'),
  industry(
    'industry.retail.small-shops',
    'Small shops with delivery',
    'Independent shops that sell from a catalogue, keep stock and deliver or hand over orders.',
  ),
];

const UNPINNED = '^0.1.0';
const STARTER_SETTINGS = { timeZone: 'UTC', currency: 'EUR', weekStartsOn: 'monday' } as const;
const use = (module: string) => ({ module, range: UNPINNED, config: {} });

/** Demo template 1 (D-1): a business that works by appointment. */
export const APPOINTMENT_SERVICES: IndustryTemplateInput = {
  templateVersion: 1,
  id: 'tpl.appointment-services',
  version: '0.1.0',
  name: 'Appointment-based services',
  description:
    'Bookings of priced services, the team and its roster, customer records, web chat intake and daily tasks.',
  industries: ['industry.services.appointments'],
  status: 'tested',
  modules: [
    use(CUSTOMERS.identity.id),
    // Bookings price services from the catalogue, and the catalogue needs the stock ledger today
    // (TODO.md section 3 asks whether a service catalogue should need stock at all).
    use(CATALOGUE.identity.id),
    use(INVENTORY.identity.id),
    use(BOOKING.identity.id),
    use(STAFF.identity.id),
    use(WEBCHAT.identity.id),
    use(TASKS.identity.id),
  ],
  roleProfiles: [
    { key: 'owner', role: 'owner', label: 'Owner' },
    { key: 'manager', role: 'manager', label: 'Manager' },
    { key: 'front_desk', role: 'operator', label: 'Front desk' },
    { key: 'practitioner', role: 'service_agent', label: 'Practitioner' },
    { key: 'client', role: 'customer', label: 'Client' },
  ],
  assistantProfiles: [],
  navigation: [],
  settings: STARTER_SETTINGS,
};

/** Demo template 2 (D-1): a small shop that sells from a catalogue and delivers. */
export const SMALL_RETAIL: IndustryTemplateInput = {
  templateVersion: 1,
  id: 'tpl.small-retail',
  version: '0.1.0',
  name: 'Small retail with delivery',
  description: 'A product catalogue, stock with a movement ledger, customer orders, customer records and web chat.',
  industries: ['industry.retail.small-shops'],
  status: 'tested',
  modules: [
    use(CUSTOMERS.identity.id),
    use(CATALOGUE.identity.id),
    use(INVENTORY.identity.id),
    use(ORDERS.identity.id),
    use(WEBCHAT.identity.id),
  ],
  roleProfiles: [
    { key: 'owner', role: 'owner', label: 'Owner' },
    { key: 'manager', role: 'manager', label: 'Manager' },
    { key: 'shop_staff', role: 'operator', label: 'Shop staff' },
    { key: 'customer', role: 'customer', label: 'Customer' },
  ],
  assistantProfiles: [],
  navigation: [],
  settings: STARTER_SETTINGS,
};

export const CATALOG: CatalogInput = {
  taxonomy: [...TAXONOMY_ROOTS, ...CAPABILITY_NODES, ...INDUSTRY_NODES],
  modules: [CUSTOMERS, INVENTORY, CATALOGUE, ORDERS, BOOKING, STAFF, TASKS, WEBCHAT],
  templates: [APPOINTMENT_SERVICES, SMALL_RETAIL],
};
