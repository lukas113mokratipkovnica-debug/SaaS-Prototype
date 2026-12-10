# Module catalog

**Governing requirement:** Architecture Amendment V2.1 (`docs/specifications/SaaS_Prototype_Architecture_Amendment_V2_1.txt`, ADR-0011). The catalog is **open-ended**: there is no fixed or maximum number of modules, industries or templates. The 60 entries below are the **seed entries** from directive §18. They are illustrative starting examples, not a mandatory package, not a maximum and not a completion criterion.

**No entry is `available`.** As of 2026-12-10 eight entries are `tested` (F3 modules: code, domain tests and lifecycle evidence under the production entitlement gate); `tested` is pre-release, so only a plan with the pre-release entitlement may activate them and tenant discovery never lists them. Every other entry is `proposed`. Never present a `proposed`, `in_development` or `tested` module as an available service (amendment §8).

## Status model

Lifecycle status (amendment §9): `proposed` → `in_development` → `tested` → `available` → `deprecated`. A status changes only with evidence:

| Status           | Required evidence before setting it                                                                                                                                   |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `proposed`       | A catalog entry with a domain statement. No code.                                                                                                                     |
| `in_development` | Accepted module specification (manifest draft, domain model, workflows, permissions, data boundaries) and a branch with code.                                         |
| `tested`         | Module tests pass: domain workflows, permission and cross-tenant negative tests, install/upgrade/disable/migration/recovery tests, recorded in `docs/TEST_REPORT.md`. |
| `available`      | `tested` plus independent security review, owner release approval, entitlements configured, health checks live. Only `available` modules may be offered to tenants.   |
| `deprecated`     | Replacement or retirement plan recorded; existing tenant data stays exportable; no new installations.                                                                 |

`Blocked` is a separate flag with a reason (licence, provider, hardware, legal review, owner decision), not a lifecycle status (I-10). The directive's `beta` maps to `tested` with a restricted entitlement.

**Kind** (amendment §5): `horizontal` = shared capability used across industries; `vertical` = industry-specific operations; `adapter` = integration with an external system or channel behind a port/adapter interface. The kinds below are **provisional** and are confirmed when each module's specification is written.

**Seed priority** is the directive's A/B/C hint (A = first vertical, B = after functional validation, C = advanced or regulation-sensitive). It orders work; it does not limit scope. Real priority follows verified demand (amendment "Development policy").

Every module, when specified, must define (amendment §3, where applicable): business rules, domain data model, workflows, UI, API contracts, permission scopes, assistant tools, knowledge requirements, configuration schema, integration adapters, analytics, validation, audit events, health monitoring, recovery procedures, tests and compliance requirements. Shared services are reused, not duplicated. Upstream candidates per seed entry: directive §18 and `docs/research/upstream-registry.md`.

## Seed entries

| ID                                    | Module                    | Kind (provisional) | Seed priority | Status   | Blocked | Implementation      | Verification                                                                |
| ------------------------------------- | ------------------------- | ------------------ | ------------- | -------- | ------- | ------------------- | --------------------------------------------------------------------------- |
| `mod.web-chat` (#01)                  | Web Chat                  | horizontal         | A             | tested   | —       | `modules/webchat`   | domain tests + lifecycle (`tests/integration/f3/catalog-lifecycle.test.ts`) |
| `mod.whatsapp` (#02)                  | WhatsApp                  | adapter            | B             | proposed | —       | none                | none                                                                        |
| `mod.email` (#03)                     | Email                     | adapter            | B             | proposed | —       | none                | none                                                                        |
| `mod.voice` (#04)                     | Voice                     | adapter            | C             | proposed | —       | none                | none                                                                        |
| `mod.instagram-dm` (#05)              | Instagram DM              | adapter            | C             | proposed | —       | none                | none                                                                        |
| `mod.viber` (#06)                     | Viber                     | adapter            | C             | proposed | —       | none                | none                                                                        |
| `mod.crm` (#07)                       | CRM                       | horizontal         | A             | proposed | —       | none                | none                                                                        |
| `mod.customer-profiles` (#08)         | Customer Profiles         | horizontal         | A             | tested   | —       | `modules/customers` | domain tests + lifecycle (`tests/integration/f3/catalog-lifecycle.test.ts`) |
| `mod.feedback` (#09)                  | Feedback                  | horizontal         | B             | proposed | —       | none                | none                                                                        |
| `mod.support-tickets` (#10)           | Support Tickets           | horizontal         | B             | proposed | —       | none                | none                                                                        |
| `mod.loyalty` (#11)                   | Loyalty                   | horizontal         | B             | proposed | —       | none                | none                                                                        |
| `mod.customer-analytics` (#12)        | Customer Analytics        | horizontal         | C             | proposed | —       | none                | none                                                                        |
| `mod.calendar` (#13)                  | Calendar                  | horizontal         | A             | proposed | —       | none                | none                                                                        |
| `mod.reservations` (#14)              | Reservations              | horizontal         | A             | tested   | —       | `modules/booking`   | domain tests + lifecycle (`tests/integration/f3/catalog-lifecycle.test.ts`) |
| `mod.reminders` (#15)                 | Reminders                 | horizontal         | A             | proposed | —       | none                | none                                                                        |
| `mod.waiting-list` (#16)              | Waiting List              | horizontal         | B             | proposed | —       | none                | none                                                                        |
| `mod.resource-booking` (#17)          | Resource Booking          | horizontal         | B             | proposed | —       | none                | none                                                                        |
| `mod.recurring-appointments` (#18)    | Recurring Appointments    | horizontal         | B             | proposed | —       | none                | none                                                                        |
| `mod.orders` (#19)                    | Orders                    | horizontal         | A             | tested   | —       | `modules/orders`    | domain tests + lifecycle (`tests/integration/f3/catalog-lifecycle.test.ts`) |
| `mod.digital-catalogue` (#20)         | Digital Catalogue         | horizontal         | A             | tested   | —       | `modules/catalog`   | domain tests + lifecycle (`tests/integration/f3/catalog-lifecycle.test.ts`) |
| `mod.pos-integration` (#21)           | POS Integration           | adapter            | B             | proposed | —       | none                | none                                                                        |
| `mod.quotations` (#22)                | Quotations                | horizontal         | B             | proposed | —       | none                | none                                                                        |
| `mod.invoicing` (#23)                 | Invoicing                 | horizontal         | C             | proposed | —       | none                | none                                                                        |
| `mod.payments` (#24)                  | Payments                  | adapter            | C             | proposed | —       | none                | none                                                                        |
| `mod.stock-management` (#25)          | Stock Management          | horizontal         | A             | tested   | —       | `modules/inventory` | domain tests + lifecycle (`tests/integration/f3/catalog-lifecycle.test.ts`) |
| `mod.recipes-and-normatives` (#26)    | Recipes and Normatives    | vertical           | B             | proposed | —       | none                | none                                                                        |
| `mod.supplier-registry` (#27)         | Supplier Registry         | horizontal         | B             | proposed | —       | none                | none                                                                        |
| `mod.purchase-orders` (#28)           | Purchase Orders           | horizontal         | B             | proposed | —       | none                | none                                                                        |
| `mod.demand-forecasting` (#29)        | Demand Forecasting        | horizontal         | C             | proposed | —       | none                | none                                                                        |
| `mod.waste-management` (#30)          | Waste Management          | vertical           | C             | proposed | —       | none                | none                                                                        |
| `mod.employees` (#31)                 | Employees                 | horizontal         | A             | tested   | —       | `modules/staff`     | domain tests + lifecycle (`tests/integration/f3/catalog-lifecycle.test.ts`) |
| `mod.shift-planning` (#32)            | Shift Planning            | horizontal         | B             | proposed | —       | none                | none                                                                        |
| `mod.task-management` (#33)           | Task Management           | horizontal         | A             | tested   | —       | `modules/tasks`     | domain tests + lifecycle (`tests/integration/f3/catalog-lifecycle.test.ts`) |
| `mod.internal-communication` (#34)    | Internal Communication    | horizontal         | B             | proposed | —       | none                | none                                                                        |
| `mod.nfc-attendance` (#35)            | NFC Attendance            | adapter            | C             | proposed | —       | none                | none                                                                        |
| `mod.leave-management` (#36)          | Leave Management          | horizontal         | C             | proposed | —       | none                | none                                                                        |
| `mod.documents` (#37)                 | Documents                 | horizontal         | B             | proposed | —       | none                | none                                                                        |
| `mod.ocr` (#38)                       | OCR                       | horizontal         | B             | proposed | —       | none                | none                                                                        |
| `mod.e-invoices` (#39)                | E-Invoices                | adapter            | C             | proposed | —       | none                | none                                                                        |
| `mod.fiscalization-integration` (#40) | Fiscalization Integration | adapter            | C             | proposed | —       | none                | none                                                                        |
| `mod.expense-management` (#41)        | Expense Management        | horizontal         | B             | proposed | —       | none                | none                                                                        |
| `mod.compliance` (#42)                | Compliance                | horizontal         | C             | proposed | —       | none                | none                                                                        |
| `mod.business-analytics` (#43)        | Business Analytics        | horizontal         | B             | proposed | —       | none                | none                                                                        |
| `mod.profitability` (#44)             | Profitability             | horizontal         | B             | proposed | —       | none                | none                                                                        |
| `mod.forecasting` (#45)               | Forecasting               | horizontal         | C             | proposed | —       | none                | none                                                                        |
| `mod.research` (#46)                  | Research                  | horizontal         | C             | proposed | —       | none                | none                                                                        |
| `mod.process-optimization` (#47)      | Process Optimization      | horizontal         | C             | proposed | —       | none                | none                                                                        |
| `mod.strategic-assistant` (#48)       | Strategic Assistant       | horizontal         | C             | proposed | —       | none                | none                                                                        |
| `mod.campaign-management` (#49)       | Campaign Management       | horizontal         | C             | proposed | —       | none                | none                                                                        |
| `mod.social-content` (#50)            | Social Content            | horizontal         | B             | proposed | —       | none                | none                                                                        |
| `mod.email-marketing` (#51)           | Email Marketing           | horizontal         | C             | proposed | —       | none                | none                                                                        |
| `mod.promotions` (#52)                | Promotions                | horizontal         | B             | proposed | —       | none                | none                                                                        |
| `mod.review-management` (#53)         | Review Management         | horizontal         | B             | proposed | —       | none                | none                                                                        |
| `mod.segmentation` (#54)              | Segmentation              | horizontal         | C             | proposed | —       | none                | none                                                                        |
| `mod.workflow-builder` (#55)          | Workflow Builder          | horizontal         | B             | proposed | —       | none                | none                                                                        |
| `mod.custom-triggers` (#56)           | Custom Triggers           | horizontal         | B             | proposed | —       | none                | none                                                                        |
| `mod.api-integrations` (#57)          | API Integrations          | adapter            | B             | proposed | —       | none                | none                                                                        |
| `mod.webhooks` (#58)                  | Webhooks                  | adapter            | B             | proposed | —       | none                | none                                                                        |
| `mod.private-assistants` (#59)        | Private Assistants        | horizontal         | B             | proposed | —       | none                | none                                                                        |
| `mod.custom-agents` (#60)             | Custom Agents             | horizontal         | C             | proposed | —       | none                | none                                                                        |

## Industry templates (seed)

Directive §18 names these as starting examples. A workspace may combine modules and templates from several industries (amendment §5). Templates are versioned and composable.

| Template                     | Status   | Notes                                                                                                                                                                                                       |
| ---------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tpl.appointment-services`   | tested   | registered in `packages/module-catalog` (D-1, FI-0053): customers, catalogue, stock, reservations, employees, web chat, tasks. `tested` like its modules: not offered to tenants until they are `available` |
| `tpl.small-retail`           | tested   | registered in `packages/module-catalog` (D-1, FI-0053): customers, catalogue, stock, orders, web chat. Not offered until its modules are `available`                                                        |
| `tpl.hospitality-restaurant` | proposed | needs vertical operations such as recipes, ingredient consumption, kitchen workflow (amendment §3 example)                                                                                                  |
| `tpl.salon`                  | proposed |                                                                                                                                                                                                             |
| `tpl.automotive-service`     | proposed | needs vehicle history, work orders, parts compatibility (amendment §3 example); no seed module covers these yet                                                                                             |
| `tpl.retail`                 | proposed |                                                                                                                                                                                                             |
| `tpl.logistics-transport`    | proposed | needs fleet, dispatch, shipment workflows (amendment §3 example); no seed module covers these yet                                                                                                           |
| `tpl.construction`           | proposed |                                                                                                                                                                                                             |
| `tpl.professional-services`  | proposed |                                                                                                                                                                                                             |
| `tpl.clinic-administration`  | proposed | requires a regulatory assessment before development                                                                                                                                                         |

OD-1 is decided (FI-0053): the engineers chose the first two templates above; the platform is meant to cover every industry over time. `tpl.salon` and `tpl.retail` stay proposed as separate, broader templates.

## Adding an entry

Anyone (the owner, a session, or later the Self-Expanding Engine through a reviewed proposal) may add a `proposed` entry: a stable ID (`mod.<slug>`), a one-paragraph domain statement explaining what makes it a genuine domain and not a renamed generic module, the provisional kind, and the industries it serves. Duplicates of an existing domain are merged rather than added. Changing an entry beyond `proposed` follows the evidence table above.
