import { randomUUID } from 'node:crypto';
import type { WorkspaceActor } from '@saas/authorization';
import type { Tx } from '@saas/db';
import type { CommandMeta, ModuleDeps, ModuleManifestDraft } from '@saas/module-kernel';
import {
  conflict,
  hasModulePermission,
  notFound,
  notify,
  oneOf,
  rateLimited,
  recordEffect,
  requireAnyPermission,
  requireEntitlement,
  requirePermission,
  runCommand,
  runQuery,
  validation,
} from '@saas/module-kernel';
import { findProfileForUser, getProfileById } from '@saas/mod-customer-profiles';

/**
 * Web Chat (#01), F3 slice: deterministic structured intake from the customer portal with a human
 * handoff to staff. No model is involved: AI answers arrive in F4 through the gateway, tool
 * registry and Policy Guard, and will use this conversation store. Message bodies never go into
 * audit records or outbox events (only ids), so customer text does not spread through the platform.
 */
export const MODULE_ID = 'mod.web-chat';

export const manifest: ModuleManifestDraft = {
  id: MODULE_ID,
  version: '0.1.0',
  name: 'Web Chat',
  kind: 'horizontal',
  dependsOn: ['mod.customer-profiles'],
  permissions: ['conversations.handle', 'conversations.start_own', 'conversations.read_own'],
  ownsTables: ['app.conversations', 'app.conversation_messages'],
  emits: [
    'conversation.started.v1',
    'conversation.message_added.v1',
    'conversation.assigned.v1',
    'conversation.closed.v1',
  ],
  blockedOn: [
    'F2 module registry/entitlements (EntitlementGate adapter)',
    'F1 apps/api routes',
    'F4 AI gateway for assistant answers',
  ],
};

export const CHAT_LIMITS = {
  /** Messages one sender may post per rolling minute (all conversations of the workspace). */
  messagesPerMinute: 10,
  /** Conversations a customer may have open at once. */
  openConversationsPerCustomer: 3,
  maxBodyLength: 2000,
} as const;

const TOPICS = ['order', 'booking', 'general'] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ConversationTopic = (typeof TOPICS)[number];
export type ConversationStatus = 'waiting_for_staff' | 'assigned' | 'closed';

export interface Conversation {
  id: string;
  customerId: string;
  topic: ConversationTopic;
  subjectId: string | null;
  status: ConversationStatus;
  assignedUserId: string | null;
  updatedAt: string;
  version: number;
}

interface ConversationRow {
  id: string;
  customer_id: string;
  topic: ConversationTopic;
  subject_id: string | null;
  status: ConversationStatus;
  assigned_user_id: string | null;
  updated_at: Date;
  version: number;
}

const COLUMNS = 'id, customer_id, topic, subject_id, status, assigned_user_id, updated_at, version';

function toConversation(r: ConversationRow): Conversation {
  return {
    id: r.id,
    customerId: r.customer_id,
    topic: r.topic,
    subjectId: r.subject_id,
    status: r.status,
    assignedUserId: r.assigned_user_id,
    updatedAt: r.updated_at.toISOString(),
    version: r.version,
  };
}

export interface ChatMessage {
  id: string;
  authorType: 'customer' | 'staff';
  /** Staff authors are shown as "staff"; the customer sees no staff user ids. */
  mine: boolean;
  body: string;
  createdAt: string;
}

/** Conversations waiting for a first staff answer, for the operational overview. */
export async function countWaitingConversations(tx: Tx, workspaceId: string): Promise<number> {
  const { rows } = await tx.query<{ n: string }>(
    `SELECT count(*) AS n FROM app.conversations WHERE workspace_id = $1 AND status = 'waiting_for_staff'`,
    [workspaceId],
  );
  return Number(rows[0]?.n ?? 0);
}

/** Customers never see which staff login owns their conversation. */
function forViewer(conversation: Conversation, access: Access): Conversation {
  return access.as === 'staff' ? conversation : { ...conversation, assignedUserId: null };
}

// ---- Access ------------------------------------------------------------------------------------

type Access = { as: 'staff' } | { as: 'customer'; customerId: string };

/**
 * Who may see a conversation: staff with conversations.handle see all of the workspace; a customer
 * sees only their own. Anything else is "not found", so existence is not disclosed.
 */
async function loadForActor(
  tx: Tx,
  actor: WorkspaceActor,
  conversationId: string,
  lock: boolean,
): Promise<{ conversation: Conversation; access: Access }> {
  if (!UUID.test(conversationId)) throw notFound('conversation');
  const { rows } = await tx.query<ConversationRow>(
    `SELECT ${COLUMNS} FROM app.conversations WHERE workspace_id = $1 AND id = $2${lock ? ' FOR UPDATE' : ''}`,
    [actor.workspaceId, conversationId],
  );
  const row = rows[0];
  if (!row) throw notFound('conversation');
  const conversation = toConversation(row);
  if (hasModulePermission(actor, 'conversations.handle')) return { conversation, access: { as: 'staff' } };
  if (hasModulePermission(actor, 'conversations.read_own')) {
    const me = await findProfileForUser(tx, actor.workspaceId, actor.userId);
    if (me?.id === conversation.customerId) return { conversation, access: { as: 'customer', customerId: me.id } };
  }
  throw notFound('conversation');
}

function validateBody(body: string): string {
  const trimmed = body.trim();
  if (trimmed.length < 1 || trimmed.length > CHAT_LIMITS.maxBodyLength) {
    throw validation('invalid_body', `message must be 1-${String(CHAT_LIMITS.maxBodyLength)} characters`);
  }
  return trimmed;
}

async function enforceRate(tx: Tx, actor: WorkspaceActor): Promise<void> {
  const { rows } = await tx.query<{ n: string }>(
    `SELECT count(*) AS n FROM app.conversation_messages
      WHERE workspace_id = $1 AND author_user_id = $2 AND created_at > clock_timestamp() - interval '1 minute'`,
    [actor.workspaceId, actor.userId],
  );
  if (Number(rows[0]?.n ?? 0) >= CHAT_LIMITS.messagesPerMinute) {
    throw rateLimited('chat_rate_limited', 'too many messages; wait a minute and try again', {
      limitPerMinute: CHAT_LIMITS.messagesPerMinute,
    });
  }
}

async function insertMessage(
  tx: Tx,
  actor: WorkspaceActor,
  conversationId: string,
  authorType: 'customer' | 'staff',
  body: string,
) {
  const id = randomUUID();
  await tx.query(
    `INSERT INTO app.conversation_messages (tenant_id, workspace_id, id, conversation_id, author_type, author_user_id, body)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [actor.tenantId, actor.workspaceId, id, conversationId, authorType, actor.userId, body],
  );
  return id;
}

async function touch(
  tx: Tx,
  workspaceId: string,
  id: string,
  status: ConversationStatus,
  assignedUserId: string | null,
) {
  const { rows } = await tx.query<ConversationRow>(
    `UPDATE app.conversations SET status = $3, assigned_user_id = $4, updated_at = now(), version = version + 1
      WHERE workspace_id = $1 AND id = $2 RETURNING ${COLUMNS}`,
    [workspaceId, id, status, assignedUserId],
  );
  return toConversation(rows[0] as ConversationRow);
}

// ---- Commands ----------------------------------------------------------------------------------

export interface StartConversationInput {
  topic: ConversationTopic;
  /**
   * The order or booking the question is about. Stored as a reference only: it grants nothing, and
   * staff open it through the orders or booking module under their own permissions.
   */
  subjectId?: string | null;
  body: string;
}

export async function startConversation(
  deps: ModuleDeps,
  actor: WorkspaceActor,
  input: StartConversationInput,
  meta: CommandMeta,
) {
  requirePermission(actor, 'conversations.start_own');
  if (!oneOf(input.topic, TOPICS)) throw validation('invalid_topic', 'topic must be order, booking or general');
  const subjectId = input.subjectId ?? null;
  if (input.topic === 'general' && subjectId !== null)
    throw validation('invalid_subject', 'general questions have no subject');
  if (subjectId !== null && !UUID.test(subjectId)) throw validation('invalid_subject', 'subjectId must be a UUID');
  const body = validateBody(input.body);
  return runCommand(deps, actor, 'chat.start', meta, input, async (tx) => {
    await requireEntitlement(deps.entitlements, tx, actor.workspaceId, MODULE_ID);
    const me = await findProfileForUser(tx, actor.workspaceId, actor.userId);
    if (me?.status !== 'active') throw conflict('customer_profile_missing', 'create your customer profile first');
    // Serialize this customer's starts so the open-conversation limit holds under concurrent requests.
    await tx.query(`SELECT 1 FROM app.customer_profiles WHERE workspace_id = $1 AND id = $2 FOR UPDATE`, [
      actor.workspaceId,
      me.id,
    ]);
    const open = await tx.query<{ n: string }>(
      `SELECT count(*) AS n FROM app.conversations WHERE workspace_id = $1 AND customer_id = $2 AND status <> 'closed'`,
      [actor.workspaceId, me.id],
    );
    if (Number(open.rows[0]?.n ?? 0) >= CHAT_LIMITS.openConversationsPerCustomer) {
      throw rateLimited('too_many_open_conversations', 'close an open conversation before starting a new one');
    }
    await enforceRate(tx, actor);
    const id = randomUUID();
    const { rows } = await tx.query<ConversationRow>(
      `INSERT INTO app.conversations (tenant_id, workspace_id, id, customer_id, topic, subject_id, status)
       VALUES ($1, $2, $3, $4, $5, $6, 'waiting_for_staff') RETURNING ${COLUMNS}`,
      [actor.tenantId, actor.workspaceId, id, me.id, input.topic, subjectId],
    );
    await insertMessage(tx, actor, id, 'customer', body);
    const conversation = toConversation(rows[0] as ConversationRow);
    await recordEffect(tx, actor, meta.correlationId, {
      action: 'conversation.started',
      targetType: 'conversation',
      targetId: id,
      eventType: 'conversation.started.v1',
      aggregateVersion: 1,
      payload: { conversationId: id, customerId: me.id, topic: input.topic },
    });
    return { status: 201, body: conversation };
  });
}

export interface PostMessageInput {
  conversationId: string;
  body: string;
}

/**
 * Add a message. A customer writes in their own open conversation. Staff write only in a
 * conversation they own: answering a waiting conversation takes it over; one owned by a colleague
 * must be taken over explicitly first (handoff is deliberate and audited).
 */
export async function postMessage(deps: ModuleDeps, actor: WorkspaceActor, input: PostMessageInput, meta: CommandMeta) {
  requireAnyPermission(actor, ['conversations.handle', 'conversations.read_own']);
  const body = validateBody(input.body);
  return runCommand(deps, actor, 'chat.post', meta, input, async (tx) => {
    await requireEntitlement(deps.entitlements, tx, actor.workspaceId, MODULE_ID);
    const { conversation, access } = await loadForActor(tx, actor, input.conversationId, true);
    if (conversation.status === 'closed') throw conflict('conversation_closed', 'the conversation is closed');
    await enforceRate(tx, actor);
    let updated: Conversation;
    if (access.as === 'staff') {
      if (conversation.assignedUserId !== null && conversation.assignedUserId !== actor.userId) {
        throw conflict('assigned_to_other', 'a colleague owns this conversation; take it over first');
      }
      await insertMessage(tx, actor, conversation.id, 'staff', body);
      updated = await touch(tx, actor.workspaceId, conversation.id, 'assigned', actor.userId);
      const customer = await getProfileById(tx, actor.workspaceId, conversation.customerId);
      if (customer?.userId) {
        await notify(tx, {
          tenantId: actor.tenantId,
          workspaceId: actor.workspaceId,
          recipientUserId: customer.userId,
          kind: 'chat.staff_replied',
          sourceKey: `chat:${conversation.id}:v${String(updated.version)}`,
          payload: { conversationId: conversation.id },
        });
      }
    } else {
      await insertMessage(tx, actor, conversation.id, 'customer', body);
      updated = await touch(tx, actor.workspaceId, conversation.id, conversation.status, conversation.assignedUserId);
      if (conversation.assignedUserId !== null) {
        await notify(tx, {
          tenantId: actor.tenantId,
          workspaceId: actor.workspaceId,
          recipientUserId: conversation.assignedUserId,
          kind: 'chat.customer_wrote',
          sourceKey: `chat:${conversation.id}:v${String(updated.version)}`,
          payload: { conversationId: conversation.id },
        });
      }
    }
    await recordEffect(tx, actor, meta.correlationId, {
      action: 'conversation.message_added',
      targetType: 'conversation',
      targetId: conversation.id,
      eventType: 'conversation.message_added.v1',
      aggregateVersion: updated.version,
      payload: { conversationId: conversation.id, authorType: access.as },
    });
    return { status: 201, body: forViewer(updated, access) };
  });
}

/** Staff take over a conversation (from the queue or from a colleague). */
export async function takeOverConversation(
  deps: ModuleDeps,
  actor: WorkspaceActor,
  input: { conversationId: string; expectedVersion: number },
  meta: CommandMeta,
) {
  requirePermission(actor, 'conversations.handle');
  return runCommand(deps, actor, 'chat.take_over', meta, input, async (tx) => {
    await requireEntitlement(deps.entitlements, tx, actor.workspaceId, MODULE_ID);
    const { conversation } = await loadForActor(tx, actor, input.conversationId, true);
    if (conversation.status === 'closed') throw conflict('conversation_closed', 'the conversation is closed');
    if (conversation.version !== input.expectedVersion) {
      throw conflict('version_conflict', 'the conversation changed; reload and retry');
    }
    if (conversation.assignedUserId === actor.userId) return { status: 200, body: conversation };
    const updated = await touch(tx, actor.workspaceId, conversation.id, 'assigned', actor.userId);
    await recordEffect(tx, actor, meta.correlationId, {
      action: 'conversation.assigned',
      targetType: 'conversation',
      targetId: conversation.id,
      eventType: 'conversation.assigned.v1',
      aggregateVersion: updated.version,
      payload: { conversationId: conversation.id, fromUserId: conversation.assignedUserId, toUserId: actor.userId },
    });
    return { status: 200, body: updated };
  });
}

/** Close a conversation: its customer, or staff with conversations.handle. */
export async function closeConversation(
  deps: ModuleDeps,
  actor: WorkspaceActor,
  input: { conversationId: string },
  meta: CommandMeta,
) {
  requireAnyPermission(actor, ['conversations.handle', 'conversations.read_own']);
  return runCommand(deps, actor, 'chat.close', meta, input, async (tx) => {
    await requireEntitlement(deps.entitlements, tx, actor.workspaceId, MODULE_ID);
    const { conversation, access } = await loadForActor(tx, actor, input.conversationId, true);
    if (conversation.status === 'closed') return { status: 200, body: forViewer(conversation, access) };
    const updated = await touch(tx, actor.workspaceId, conversation.id, 'closed', conversation.assignedUserId);
    await recordEffect(tx, actor, meta.correlationId, {
      action: 'conversation.closed',
      targetType: 'conversation',
      targetId: conversation.id,
      eventType: 'conversation.closed.v1',
      aggregateVersion: updated.version,
      payload: { conversationId: conversation.id, closedBy: access.as },
    });
    return { status: 200, body: forViewer(updated, access) };
  });
}

// ---- Queries -----------------------------------------------------------------------------------

/** Staff inbox: open conversations, waiting first, then most recent activity. */
export async function listInbox(deps: ModuleDeps, actor: WorkspaceActor, limit = 50): Promise<Conversation[]> {
  requirePermission(actor, 'conversations.handle');
  return runQuery(deps, actor, async (tx) => {
    const { rows } = await tx.query<ConversationRow>(
      `SELECT ${COLUMNS} FROM app.conversations WHERE workspace_id = $1 AND status <> 'closed'
        ORDER BY (status = 'waiting_for_staff') DESC, updated_at DESC, id LIMIT $2`,
      [actor.workspaceId, Math.min(Math.max(limit, 1), 100)],
    );
    return rows.map(toConversation);
  });
}

export async function listMyConversations(deps: ModuleDeps, actor: WorkspaceActor): Promise<Conversation[]> {
  requirePermission(actor, 'conversations.read_own');
  return runQuery(deps, actor, async (tx) => {
    const me = await findProfileForUser(tx, actor.workspaceId, actor.userId);
    if (!me) return [];
    const { rows } = await tx.query<ConversationRow>(
      `SELECT ${COLUMNS} FROM app.conversations WHERE workspace_id = $1 AND customer_id = $2
        ORDER BY updated_at DESC, id LIMIT 50`,
      [actor.workspaceId, me.id],
    );
    return rows.map((r) => ({ ...toConversation(r), assignedUserId: null }));
  });
}

export async function getThread(
  deps: ModuleDeps,
  actor: WorkspaceActor,
  conversationId: string,
): Promise<{ conversation: Conversation; messages: ChatMessage[] }> {
  requireAnyPermission(actor, ['conversations.handle', 'conversations.read_own']);
  return runQuery(deps, actor, async (tx) => {
    const { conversation, access } = await loadForActor(tx, actor, conversationId, false);
    const { rows } = await tx.query<{
      id: string;
      author_type: 'customer' | 'staff';
      author_user_id: string;
      body: string;
      created_at: Date;
    }>(
      `SELECT id, author_type, author_user_id, body, created_at FROM app.conversation_messages
        WHERE workspace_id = $1 AND conversation_id = $2 ORDER BY created_at, id LIMIT 500`,
      [actor.workspaceId, conversation.id],
    );
    const messages = rows.map((r) => ({
      id: r.id,
      authorType: r.author_type,
      mine: r.author_user_id === actor.userId,
      body: r.body,
      createdAt: r.created_at.toISOString(),
    }));
    return { conversation: forViewer(conversation, access), messages };
  });
}
