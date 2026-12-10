// The Knowledge, business layer (FI-0089, TASK-0035): licence per document, rejection, one
// document per content digest, batch import and lessons from feedback, on the F4 knowledge store.
// SYNTHETIC TEST DATA ONLY.
import { randomUUID } from 'node:crypto';
import type { KnowledgeDocumentInput } from '@saas/intel-workforce';
import {
  addKnowledgeDocument,
  importKnowledgeDocuments,
  KNOWLEDGE_IMPORT_MAX,
  proposeKnowledgeLesson,
  retrieveKnowledge,
  setKnowledgeStatus,
} from '@saas/intel-workforce';
import { DomainError } from '@saas/module-kernel';
import { withWorkspace } from '@saas/tenancy';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Org } from './f3/fixtures.js';
import { readAs, runtimePool, seedOrg } from './f3/fixtures.js';

let a: Org;
let b: Org;

const access = (org: Org, who: string) => {
  const user = org.users[who];
  if (!user) throw new Error(`no fixture user ${who}`);
  return { userId: user.userId, workspaceId: org.workspaceId, correlationId: `kb-${randomUUID().slice(0, 8)}` };
};

async function expectCode(promise: Promise<unknown>, code: string): Promise<void> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(DomainError);
  expect((error as DomainError).code).toBe(code);
}

const doc = (title: string, body: string, extra: Partial<KnowledgeDocumentInput> = {}): KnowledgeDocumentInput => ({
  title,
  body,
  audience: 'staff',
  sourceRef: 'test://kb',
  ...extra,
});

function search(org: Org, who: string, query: string) {
  return withWorkspace(runtimePool, access(org, who), (tx) =>
    retrieveKnowledge(tx, org.workspaceId, 'staff', query, 5),
  );
}

beforeAll(async () => {
  a = await seedOrg('kb-a', { owner: 'owner', operator: 'operator', alice: 'customer' });
  b = await seedOrg('kb-b', { owner: 'owner' });
});

describe('The Knowledge, business layer', () => {
  it('imports a batch once: repeats return the existing id, and the licence is stored', async () => {
    const tag = randomUUID().slice(0, 8);
    const batch = [
      doc(`Tyre pressure ${tag}`, 'Check tyre pressure monthly.', { license: 'CC0-1.0' }),
      doc(`Rotation ${tag}`, 'Rotate tyres every 10,000 km.'),
      doc(`Tyre pressure ${tag}`, 'Check tyre pressure monthly.', { license: 'CC0-1.0' }),
    ];
    const first = await importKnowledgeDocuments(runtimePool, access(a, 'owner'), batch);
    expect(first).toMatchObject({ created: 2, existing: 1 });
    expect(first.ids[0]).toBe(first.ids[2]);
    const again = await importKnowledgeDocuments(runtimePool, access(a, 'owner'), batch);
    expect(again).toMatchObject({ created: 0, existing: 3 });
    expect(again.ids).toEqual(first.ids);
    const single = await addKnowledgeDocument(runtimePool, access(a, 'owner'), batch[1] as KnowledgeDocumentInput);
    expect(single).toBe(first.ids[1]);
    const rows = await readAs<{ license: string; status: string }>(
      a,
      `SELECT license, status FROM app.knowledge_documents WHERE workspace_id = $1 AND id = ANY($2::uuid[]) ORDER BY license`,
      [a.workspaceId, first.ids.slice(0, 2)],
    );
    expect(rows).toEqual([
      { license: 'CC0-1.0', status: 'draft' },
      { license: 'internal', status: 'draft' },
    ]);
  });

  it('stores nothing when one document in the batch is invalid, and bounds the batch size', async () => {
    const tag = randomUUID().slice(0, 8);
    await expectCode(
      importKnowledgeDocuments(runtimePool, access(a, 'owner'), [doc(`Valid ${tag}`, 'Body.'), doc('', 'No title.')]),
      'invalid_document',
    );
    const rows = await readAs(a, `SELECT 1 FROM app.knowledge_documents WHERE workspace_id = $1 AND title = $2`, [
      a.workspaceId,
      `Valid ${tag}`,
    ]);
    expect(rows).toHaveLength(0);
    await expectCode(importKnowledgeDocuments(runtimePool, access(a, 'owner'), []), 'invalid_batch');
    const tooMany = Array.from({ length: KNOWLEDGE_IMPORT_MAX + 1 }, (_, i) => doc(`Doc ${i} ${tag}`, 'Body.'));
    await expectCode(importKnowledgeDocuments(runtimePool, access(a, 'owner'), tooMany), 'invalid_batch');
  });

  it('only staff who configure operations import, approve or reject', async () => {
    await expectCode(
      importKnowledgeDocuments(runtimePool, access(a, 'operator'), [doc(`Op ${randomUUID()}`, 'Body.')]),
      'permission_denied',
    );
    await expectCode(
      importKnowledgeDocuments(runtimePool, access(a, 'alice'), [doc(`Cust ${randomUUID()}`, 'Body.')]),
      'permission_denied',
    );
  });

  it('rejects drafts for good, and assistants read approved documents only', async () => {
    const tag = randomUUID().slice(0, 8);
    const { ids } = await importKnowledgeDocuments(runtimePool, access(a, 'owner'), [
      doc(`Balancing ${tag}`, `Wheel balancing ${tag} keeps steering smooth.`),
      doc(`Rumour ${tag}`, `Wheel balancing ${tag} is never needed.`),
    ]);
    const [good, bad] = ids as [string, string];
    await setKnowledgeStatus(runtimePool, access(a, 'owner'), { documentId: good, status: 'approved' });
    await setKnowledgeStatus(runtimePool, access(a, 'owner'), { documentId: bad, status: 'rejected' });
    // A rejected draft cannot be approved later, and an approved document cannot be rejected.
    await expectCode(
      setKnowledgeStatus(runtimePool, access(a, 'owner'), { documentId: bad, status: 'approved' }),
      'document_not_changeable',
    );
    await expectCode(
      setKnowledgeStatus(runtimePool, access(a, 'owner'), { documentId: good, status: 'rejected' }),
      'document_not_changeable',
    );
    const found = await search(a, 'owner', `balancing ${tag}`);
    expect(found.map((d) => d.id)).toEqual([good]);
    // A repeated import of the rejected text does not bring it back.
    const again = await importKnowledgeDocuments(runtimePool, access(a, 'owner'), [
      doc(`Rumour ${tag}`, `Wheel balancing ${tag} is never needed.`),
    ]);
    expect(again.ids).toEqual([bad]);
    expect((await search(a, 'owner', `balancing ${tag}`)).map((d) => d.id)).toEqual([good]);
  });

  it('turns feedback into a staff-only draft that assistants do not read until approved', async () => {
    const tag = randomUUID().slice(0, 8);
    const id = await proposeKnowledgeLesson(runtimePool, access(a, 'operator'), {
      question: `How should retries work ${tag}?`,
      lesson: `Use bounded retries ${tag} with an idempotency key.`,
      outcome: 'failure',
    });
    const rows = await readAs<{ status: string; audience: string; source_ref: string; license: string }>(
      a,
      `SELECT status, audience, source_ref, license FROM app.knowledge_documents WHERE workspace_id = $1 AND id = $2`,
      [a.workspaceId, id],
    );
    expect(rows).toEqual([{ status: 'draft', audience: 'staff', source_ref: 'lesson:failure', license: 'internal' }]);
    expect(await search(a, 'owner', `retries ${tag}`)).toEqual([]);
    await setKnowledgeStatus(runtimePool, access(a, 'owner'), { documentId: id, status: 'approved' });
    expect((await search(a, 'owner', `retries ${tag}`)).map((d) => d.id)).toEqual([id]);
    await expectCode(
      proposeKnowledgeLesson(runtimePool, access(a, 'operator'), {
        question: 'x',
        lesson: 'y',
        outcome: 'maybe' as 'success',
      }),
      'invalid_lesson',
    );
  });

  it('keeps every workspace apart: same text twice, no reads or writes across workspaces', async () => {
    const tag = randomUUID().slice(0, 8);
    const same = doc(`Shared text ${tag}`, `Alignment ${tag} after pothole damage.`);
    const [inA] = (await importKnowledgeDocuments(runtimePool, access(a, 'owner'), [same])).ids;
    const [inB] = (await importKnowledgeDocuments(runtimePool, access(b, 'owner'), [same])).ids;
    expect(inA).not.toBe(inB);
    await setKnowledgeStatus(runtimePool, access(a, 'owner'), { documentId: inA as string, status: 'approved' });
    expect(await search(b, 'owner', `alignment ${tag}`)).toEqual([]);
    // B's owner cannot change A's document, and A's owner cannot act in B's workspace.
    await expectCode(
      setKnowledgeStatus(runtimePool, { ...access(b, 'owner') }, { documentId: inA as string, status: 'retired' }),
      'document_not_changeable',
    );
    await expect(
      importKnowledgeDocuments(runtimePool, { ...access(a, 'owner'), workspaceId: b.workspaceId }, [
        doc(`Intruder ${tag}`, 'Body.'),
      ]),
    ).rejects.toThrow();
    const rows = await readAs(b, `SELECT 1 FROM app.knowledge_documents WHERE workspace_id = $1 AND title = $2`, [
      b.workspaceId,
      `Intruder ${tag}`,
    ]);
    expect(rows).toHaveLength(0);
  });
});
