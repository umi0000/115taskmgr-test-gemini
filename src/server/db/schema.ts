import { sqliteTable, text, integer, uniqueIndex, index } from 'drizzle-orm/sqlite-core';

export const users = sqliteTable(
  'users',
  {
    id: text('id').primaryKey(),
    oidcSub: text('oidc_sub').notNull(),
    username: text('username').notNull(),
    displayName: text('display_name').notNull(),
    email: text('email'),
    avatarUrl: text('avatar_url'),
    passwordHash: text('password_hash'),
    mustChangeCredentials: integer('must_change_credentials', { mode: 'boolean' })
      .notNull()
      .default(false),
    oidcRolesJson: text('oidc_roles_json').notNull().default('[]'),
    oidcIsAdmin: integer('oidc_is_admin', { mode: 'boolean' }).notNull().default(false),
    manualRoleOverride: text('manual_role_override'), // 'admin' | 'member' | null
    isAdmin: integer('is_admin', { mode: 'boolean' }).notNull().default(false),
    isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
    createdAt: integer('created_at').notNull(),
    lastLoginAt: integer('last_login_at').notNull(),
  },
  (table) => [
    uniqueIndex('idx_users_oidc_sub').on(table.oidcSub),
    index('idx_users_username').on(table.username),
    index('idx_users_email').on(table.email),
  ]
);

export const sessions = sqliteTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: integer('expires_at').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [index('idx_sessions_user_id').on(table.userId)]
);

export const systemSettings = sqliteTable('system_settings', {
  key: text('key').primaryKey(),
  valueJson: text('value_json').notNull(),
  updatedAt: integer('updated_at').notNull(),
  updatedBy: text('updated_by'),
});

export const tasks = sqliteTable(
  'tasks',
  {
    id: text('id').primaryKey(),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    category: text('category').notNull().default('常规'),
    priority: text('priority').notNull().default('medium'), // low | medium | high | urgent
    status: text('status').notNull().default('open'), // draft | open | in_progress | completed | archived
    allowSelfClaim: integer('allow_self_claim', { mode: 'boolean' }).notNull().default(true),
    maxAssignees: integer('max_assignees'), // null means unlimited
    baseSubsidyCents: integer('base_subsidy_cents').notNull().default(0),
    requireReview: integer('require_review', { mode: 'boolean' }).notNull().default(true),
    requireClaimApproval: integer('require_claim_approval', { mode: 'boolean' })
      .notNull()
      .default(false),
    dueDate: integer('due_date'),
    createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    index('idx_tasks_status_created').on(table.status, table.createdAt),
    index('idx_tasks_category').on(table.category),
  ]
);

export const taskAssignments = sqliteTable(
  'task_assignments',
  {
    id: text('id').primaryKey(),
    taskId: text('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    assignType: text('assign_type').notNull(), // self_claim | admin_assign
    status: text('status').notNull(), // pending_claim | in_progress | submitted | revision_needed | completed | cancelled
    memberSubsidyMode: text('member_subsidy_mode').notNull().default('addon'), // addon | override
    memberSubsidyCents: integer('member_subsidy_cents').notNull().default(0),
    memberSubsidyNote: text('member_subsidy_note').notNull().default(''),
    effectiveSubsidyCents: integer('effective_subsidy_cents').notNull().default(0),
    submissionNote: text('submission_note').notNull().default(''),
    reviewNote: text('review_note').notNull().default(''),
    reviewedBy: text('reviewed_by').references(() => users.id, { onDelete: 'set null' }),
    reviewedAt: integer('reviewed_at'),
    settlementStatus: text('settlement_status').notNull().default('pending'), // pending | settled | waived
    settledAt: integer('settled_at'),
    settledBy: text('settled_by').references(() => users.id, { onDelete: 'set null' }),
    claimedAt: integer('claimed_at').notNull(),
    completedAt: integer('completed_at'),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('idx_assignments_task_user').on(table.taskId, table.userId),
    index('idx_assignments_user_status').on(table.userId, table.status),
    index('idx_assignments_status').on(table.status),
    index('idx_assignments_settlement').on(table.settlementStatus, table.status),
  ]
);

export const auditLogs = sqliteTable(
  'audit_logs',
  {
    id: text('id').primaryKey(),
    actorId: text('actor_id'),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id').notNull(),
    action: text('action').notNull(),
    detailJson: text('detail_json').notNull().default('{}'),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [index('idx_audit_entity').on(table.entityType, table.entityId)]
);
