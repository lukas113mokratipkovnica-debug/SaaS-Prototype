// Regression tests for the fixes from the independent F3 security review (thread fgto52,
// 2026-12-09): entitlement on every command, malformed-input mapping, stock bounds, the narrowed
// worker notification policy, strict instants and catalog stock-link visibility.
// SYNTHETIC TEST DATA ONLY.
import type { WorkspaceActor } from '@saas/authorization';
import { withContext } from '@saas/db';
import { createCatalogItem, listCatalog } from '@saas/mod-catalog';
import { ensureMyProfile } from '@saas/mod-customer-profiles';
import { createStockItem, MAX_ON_HAND, recordMovement } from '@saas/mod-inventory';
import { getOrder } from '@saas/mod-orders';
import { changeShift, createEmployee, planShift } from '@saas/mod-staff';
import { createTask, transitionTask } from '@saas/mod-tasks';
import { closeConversation, postMessage, startConversation, takeOverConversation } from '@saas/mod-webchat';
import type { ModuleDeps } from '@saas/module-kernel';
import { configureOperations, DomainError } from '@saas/module-kernel';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Org } from './fixtures.js';
import {
  ALL_MODULES,
  DEFAULT_SETTINGS,
  depsFor,
  meta,
  resolveActor,
  runtimePool,
  seedOrg,
  workerPool,
} from './fixtures.js';

let org: Org;
let owner: WorkspaceActor;
let op: WorkspaceActor;
let customer: WorkspaceActor;
let deps: ModuleDeps;

async function expectDomainError(promise: Promise<unknown>, code: string): Promise<DomainError> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(DomainError);
  expect((error as DomainError).code).toBe(code);
  return error as DomainError;
}

beforeAll(async () => {
  org = await seedOrg('harden', { owner: 'owner', op: 'operator', customer: 'customer' });
  owner = await resolveActor(org, 'owner');
  op = await resolveActor(org, 'op');
  customer = await resolveActor(org, 'customer');
  deps = depsFor({ [org.workspaceId]: ALL_MODULES });
  await configureOperations(deps, owner, DEFAULT_SETTINGS, meta('settings'));
});

afterAll(async () => {
  await runtimePool.end();
  await workerPool.end();
});

describe('security review fixes', () => {
  it('stops every command of a disabled module, not only creates (L2)', async () => {
    const emp = (await createEmployee(deps, owner, { displayName: 'Op Test', userId: op.userId }, meta('e'))).body;
    const shift = (
      await planShift(
        deps,
        owner,
        { employeeId: emp.id, startsAt: '2031-02-03T08:00:00Z', endsAt: '2031-02-03T12:00:00Z' },
        meta('s'),
      )
    ).body;
    const task = (await createTask(deps, owner, { title: 'Check', assigneeEmployeeId: emp.id }, meta('t'))).body;
    await ensureMyProfile(deps, customer, { displayName: 'Customer Test' }, meta('p'));
    const conv = (await startConversation(deps, customer, { topic: 'general', body: 'hi' }, meta('c'))).body;

    const off = depsFor({ [org.workspaceId]: ['mod.customer-profiles'] });
    await expectDomainError(
      changeShift(off, owner, { shiftId: shift.id, expectedVersion: shift.version, cancel: true }, meta('x')),
      'module_not_enabled',
    );
    await expectDomainError(
      transitionTask(off, op, { taskId: task.id, expectedVersion: task.version, action: 'start' }, meta('x')),
      'module_not_enabled',
    );
    await expectDomainError(
      postMessage(off, op, { conversationId: conv.id, body: 'x' }, meta('x')),
      'module_not_enabled',
    );
    await expectDomainError(
      takeOverConversation(off, op, { conversationId: conv.id, expectedVersion: conv.version }, meta('x')),
      'module_not_enabled',
    );
    await expectDomainError(
      closeConversation(off, customer, { conversationId: conv.id }, meta('x')),
      'module_not_enabled',
    );
  });

  it('maps malformed identifiers to a validation error instead of a database error (L5)', async () => {
    await expectDomainError(
      transitionTask(deps, owner, { taskId: 'not-a-uuid', expectedVersion: 1, action: 'start' }, meta('x')),
      'invalid_input',
    );
    const e = await expectDomainError(
      transitionTask(deps, owner, { taskId: 'not-a-uuid', expectedVersion: 1, action: 'finish' }, meta('x')),
      'invalid_input',
    );
    expect(e.status).toBe(400);
    expect(e.message).not.toMatch(/uuid|syntax/i);
    // Modules that validate ids themselves keep answering "not found".
    await expectDomainError(getOrder(deps, owner, 'not-a-uuid'), 'order_not_found');
  });

  it('requires an explicit offset on shift and task times', async () => {
    const emp = (await createEmployee(deps, owner, { displayName: 'Offset Test' }, meta('e'))).body;
    await expectDomainError(
      planShift(
        deps,
        owner,
        { employeeId: emp.id, startsAt: '2031-02-04T08:00:00', endsAt: '2031-02-04T12:00:00' },
        meta('s'),
      ),
      'invalid_instant',
    );
    await expectDomainError(
      createTask(deps, owner, { title: 'Due', dueAt: '2031-02-04' }, meta('t')),
      'invalid_instant',
    );
  });

  it('keeps stock levels inside the exact-number range (L3)', async () => {
    const item = (await createStockItem(deps, owner, { sku: 'BIG', name: 'Big', unit: 'pcs' }, meta('st'))).body;
    // Test-only shortcut: move the projection near the bound with a raw runtime write (no ledger
    // rows); the module path under test is the next receipt.
    const ctx = { tenantId: org.tenantId, workspaceId: org.workspaceId, userId: owner.userId };
    const updated = await withContext(runtimePool, ctx, (tx) =>
      tx.query(`UPDATE app.stock_items SET on_hand = $3 WHERE workspace_id = $1 AND id = $2`, [
        org.workspaceId,
        item.id,
        MAX_ON_HAND - 5,
      ]),
    );
    expect(updated.rowCount).toBe(1);
    await expectDomainError(
      recordMovement(
        deps,
        owner,
        { kind: 'receipt', stockItemId: item.id, quantity: 10, referenceId: 'DN-BIG' },
        meta('r'),
      ),
      'stock_out_of_range',
    );
    await expect(
      withContext(runtimePool, { tenantId: org.tenantId, workspaceId: org.workspaceId, userId: owner.userId }, (tx) =>
        tx.query(`UPDATE app.stock_items SET on_hand = $3 WHERE workspace_id = $1 AND id = $2`, [
          org.workspaceId,
          item.id,
          MAX_ON_HAND + 1,
        ]),
      ),
    ).rejects.toThrow(/stock_items_on_hand_bounds/);
  });

  it('lets the reminder worker insert only reminder notifications', async () => {
    const ctx = { tenantId: org.tenantId, workspaceId: org.workspaceId };
    await expect(
      withContext(workerPool, ctx, (tx) =>
        tx.query(
          `INSERT INTO app.notifications (tenant_id, workspace_id, id, recipient_user_id, kind, source_key, payload)
           VALUES ($1, $2, gen_random_uuid(), $3, 'chat.staff_replied', 'forged', '{}')`,
          [org.tenantId, org.workspaceId, customer.userId],
        ),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it('hides the internal stock link from customers', async () => {
    const stock = (await createStockItem(deps, owner, { sku: 'LINK', name: 'Linked', unit: 'pcs' }, meta('st'))).body;
    await createCatalogItem(
      deps,
      owner,
      {
        sku: 'LINKED',
        kind: 'product',
        name: 'Linked item',
        priceMinor: 100,
        currency: 'EUR',
        stockItemId: stock.id,
        stockUnitsPerItem: 2,
      },
      meta('i'),
    );
    const asCustomer = (await listCatalog(deps, customer)).find((i) => i.sku === 'LINKED');
    expect(asCustomer).toMatchObject({ stockItemId: null, stockUnitsPerItem: null });
    const asStaff = (await listCatalog(deps, op)).find((i) => i.sku === 'LINKED');
    expect(asStaff).toMatchObject({ stockItemId: stock.id, stockUnitsPerItem: 2 });
  });
});
