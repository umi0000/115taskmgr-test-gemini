import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import { and, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import { taskAssignments, tasks, users } from '../db/schema';
import { getSystemSettings, writeAuditLog, type AppDb } from '../db/client';
import { requireAdmin, requireAuth } from '../middleware/auth';
import { computeEffectiveSubsidyCents, type MemberSubsidyMode } from '@shared/subsidy';
import type { HonoEnv } from '../types';
import type {
  AssignmentStatus,
  AssignmentView,
  AssignType,
  AuthUser,
  SettlementStatus,
  TaskDetail,
  TaskPriority,
  TaskStatus,
  TaskSummary,
} from '@shared/types';

export const tasksRoutes = new Hono<HonoEnv>();

const ACTIVE_ASSIGNMENT_STATUSES: AssignmentStatus[] = [
  'pending_claim',
  'in_progress',
  'submitted',
  'revision_needed',
  'completed',
];

export function formatAssignmentForViewer(
  row: typeof taskAssignments.$inferSelect,
  member: { username: string; displayName: string; email: string | null; avatarUrl: string | null },
  viewer: AuthUser,
  showMemberSubsidyPublicly: boolean
): AssignmentView {
  const canSeePersonalSubsidy =
    viewer.isAdmin || viewer.id === row.userId || showMemberSubsidyPublicly;

  return {
    id: row.id,
    taskId: row.taskId,
    userId: row.userId,
    username: member.username,
    displayName: member.displayName,
    email: viewer.isAdmin || viewer.id === row.userId ? member.email : null,
    avatarUrl: member.avatarUrl,
    assignType: row.assignType as AssignType,
    status: row.status as AssignmentStatus,
    memberSubsidyMode: canSeePersonalSubsidy ? (row.memberSubsidyMode as MemberSubsidyMode) : null,
    memberSubsidyCents: canSeePersonalSubsidy ? row.memberSubsidyCents : null,
    memberSubsidyNote: canSeePersonalSubsidy ? row.memberSubsidyNote : null,
    effectiveSubsidyCents: canSeePersonalSubsidy ? row.effectiveSubsidyCents : null,
    submissionNote:
      viewer.isAdmin || viewer.id === row.userId ? row.submissionNote : '',
    reviewNote: viewer.isAdmin || viewer.id === row.userId ? row.reviewNote : '',
    reviewedBy: row.reviewedBy ?? null,
    reviewedAt: row.reviewedAt ?? null,
    settlementStatus: row.settlementStatus as SettlementStatus,
    settledAt: row.settledAt ?? null,
    claimedAt: row.claimedAt,
    completedAt: row.completedAt ?? null,
    updatedAt: row.updatedAt,
  };
}

async function buildTaskSummaries(
  db: AppDb,
  taskRows: Array<typeof tasks.$inferSelect>,
  viewer: AuthUser,
  showMemberSubsidyPublicly: boolean
): Promise<TaskSummary[]> {
  if (taskRows.length === 0) return [];

  const taskIds = taskRows.map((t) => t.id);
  const creatorIds = Array.from(
    new Set(taskRows.map((t) => t.createdBy).filter((x): x is string => Boolean(x)))
  );

  const [assignmentRows, creatorRows] = await Promise.all([
    db
      .select({
        assignment: taskAssignments,
        user: {
          username: users.username,
          displayName: users.displayName,
          email: users.email,
          avatarUrl: users.avatarUrl,
        },
      })
      .from(taskAssignments)
      .innerJoin(users, eq(taskAssignments.userId, users.id))
      .where(inArray(taskAssignments.taskId, taskIds)),
    creatorIds.length > 0
      ? db
          .select({ id: users.id, displayName: users.displayName })
          .from(users)
          .where(inArray(users.id, creatorIds))
      : Promise.resolve([]),
  ]);

  const creatorMap = new Map(creatorRows.map((u) => [u.id, u.displayName]));
  const assignmentsByTask = new Map<
    string,
    Array<{
      assignment: typeof taskAssignments.$inferSelect;
      user: {
        username: string;
        displayName: string;
        email: string | null;
        avatarUrl: string | null;
      };
    }>
  >();

  for (const item of assignmentRows) {
    const list = assignmentsByTask.get(item.assignment.taskId) ?? [];
    list.push(item);
    assignmentsByTask.set(item.assignment.taskId, list);
  }

  return taskRows.map((t) => {
    const list = assignmentsByTask.get(t.id) ?? [];
    const activeList = list.filter((x) => x.assignment.status !== 'cancelled');
    const completedCount = activeList.filter((x) => x.assignment.status === 'completed').length;
    const pendingReviewCount = activeList.filter(
      (x) => x.assignment.status === 'submitted' || x.assignment.status === 'pending_claim'
    ).length;

    const mine = list.find(
      (x) => x.assignment.userId === viewer.id && x.assignment.status !== 'cancelled'
    );

    return {
      id: t.id,
      title: t.title,
      description: t.description,
      category: t.category,
      priority: t.priority as TaskPriority,
      status: t.status as TaskStatus,
      allowSelfClaim: t.allowSelfClaim,
      maxAssignees: t.maxAssignees ?? null,
      activeAssigneeCount: activeList.length,
      completedAssigneeCount: completedCount,
      pendingReviewCount,
      baseSubsidyCents: t.baseSubsidyCents,
      requireReview: t.requireReview,
      requireClaimApproval: t.requireClaimApproval,
      dueDate: t.dueDate ?? null,
      createdBy: t.createdBy ?? null,
      creatorName: t.createdBy ? (creatorMap.get(t.createdBy) ?? null) : null,
      createdAt: t.createdAt,
      updatedAt: t.updatedAt,
      myAssignment: mine
        ? formatAssignmentForViewer(
            mine.assignment,
            mine.user,
            viewer,
            showMemberSubsidyPublicly
          )
        : null,
    };
  });
}

// 1. 获取任务列表
tasksRoutes.get('/', requireAuth, async (c) => {
  const db = c.get('db');
  const viewer = c.get('user')!;
  const settings = await getSystemSettings(db);

  const statusFilter = c.req.query('status');
  const categoryFilter = c.req.query('category');
  const claimableOnly = c.req.query('claimableOnly') === 'true';
  const includeArchived = c.req.query('includeArchived') === 'true' && viewer.isAdmin;
  const search = (c.req.query('search') || '').trim().toLowerCase();

  let rows = await db.select().from(tasks).orderBy(desc(tasks.createdAt));

  // 普通成员不可见草稿与归档任务（除非本人已被指派在归档任务中，在我的工作台查询）
  if (!viewer.isAdmin) {
    rows = rows.filter((t) => t.status !== 'draft' && t.status !== 'archived');
  } else if (!includeArchived && !statusFilter) {
    rows = rows.filter((t) => t.status !== 'archived');
  }

  if (statusFilter && statusFilter !== 'all') {
    rows = rows.filter((t) => t.status === statusFilter);
  }
  if (categoryFilter && categoryFilter !== 'all') {
    rows = rows.filter((t) => t.category === categoryFilter);
  }
  if (search) {
    rows = rows.filter(
      (t) =>
        t.title.toLowerCase().includes(search) ||
        t.description.toLowerCase().includes(search) ||
        t.category.toLowerCase().includes(search)
    );
  }

  let summaries = await buildTaskSummaries(
    db,
    rows,
    viewer,
    settings.show_member_subsidy_publicly
  );

  if (claimableOnly) {
    summaries = summaries.filter((t) => {
      const hasQuota =
        t.maxAssignees === null || t.activeAssigneeCount < t.maxAssignees;
      const canStatusClaim = t.status === 'open' || t.status === 'in_progress';
      return t.allowSelfClaim && canStatusClaim && hasQuota && !t.myAssignment;
    });
  }

  return c.json({ tasks: summaries });
});

// 2. 获取单个任务详情及全部参与成员列表
tasksRoutes.get('/:id', requireAuth, async (c) => {
  const db = c.get('db');
  const viewer = c.get('user')!;
  const taskId = c.req.param('id');

  const taskRow = (await db.select().from(tasks).where(eq(tasks.id, taskId)).limit(1))[0];
  if (!taskRow) {
    return c.json({ error: '任务不存在' }, 404);
  }
  if (!viewer.isAdmin && taskRow.status === 'draft') {
    return c.json({ error: '无权查看草稿任务' }, 403);
  }

  const settings = await getSystemSettings(db);
  const [summary] = await buildTaskSummaries(
    db,
    [taskRow],
    viewer,
    settings.show_member_subsidy_publicly
  );

  const assignmentRows = await db
    .select({
      assignment: taskAssignments,
      user: {
        username: users.username,
        displayName: users.displayName,
        email: users.email,
        avatarUrl: users.avatarUrl,
      },
    })
    .from(taskAssignments)
    .innerJoin(users, eq(taskAssignments.userId, users.id))
    .where(
      and(
        eq(taskAssignments.taskId, taskId),
        ne(taskAssignments.status, 'cancelled')
      )
    )
    .orderBy(desc(taskAssignments.claimedAt));

  const detail: TaskDetail = {
    ...summary!,
    assignments: assignmentRows.map((r) =>
      formatAssignmentForViewer(
        r.assignment,
        r.user,
        viewer,
        settings.show_member_subsidy_publicly
      )
    ),
  };

  return c.json({ task: detail });
});

const initialAssignItemSchema = z.object({
  userId: z.string().min(1),
  memberSubsidyMode: z.enum(['addon', 'override']).default('addon'),
  memberSubsidyCents: z.number().int().default(0),
  memberSubsidyNote: z.string().max(300).default(''),
});

const createTaskSchema = z.object({
  title: z.string().trim().min(1, '任务标题不能为空').max(150),
  description: z.string().max(10000).default(''),
  category: z.string().trim().min(1).max(40).default('常规'),
  priority: z.enum(['low', 'medium', 'high', 'urgent']).default('medium'),
  status: z.enum(['draft', 'open', 'in_progress', 'completed', 'archived']).default('open'),
  allowSelfClaim: z.boolean().default(true),
  maxAssignees: z.number().int().min(1).max(500).nullable().default(null),
  baseSubsidyCents: z.number().int().min(0).default(0),
  requireReview: z.boolean().optional(),
  requireClaimApproval: z.boolean().optional(),
  dueDate: z.number().int().nullable().default(null),
  initialAssignments: z.array(initialAssignItemSchema).optional(),
});

// 3. 管理员创建任务（支持自定义验收开关及同步指派成员+个人补助）
tasksRoutes.post('/', requireAdmin, zValidator('json', createTaskSchema), async (c) => {
  const db = c.get('db');
  const admin = c.get('user')!;
  const input = c.req.valid('json');
  const settings = await getSystemSettings(db);

  const uniqueAssigns = new Map<string, z.infer<typeof initialAssignItemSchema>>();
  for (const item of input.initialAssignments ?? []) {
    uniqueAssigns.set(item.userId, item);
  }

  if (input.maxAssignees !== null && uniqueAssigns.size > input.maxAssignees) {
    return c.json(
      { error: `初始指派人数 (${uniqueAssigns.size}) 不能超过任务人数上限 (${input.maxAssignees})` },
      400
    );
  }

  const requireReview = input.requireReview ?? settings.default_require_review;
  const requireClaimApproval =
    input.requireClaimApproval ?? settings.default_require_claim_approval;

  const now = Date.now();
  const taskId = crypto.randomUUID();
  const effectiveInitialStatus: TaskStatus =
    input.status === 'open' && uniqueAssigns.size > 0 ? 'in_progress' : input.status;

  await db.insert(tasks).values({
    id: taskId,
    title: input.title,
    description: input.description,
    category: input.category,
    priority: input.priority,
    status: effectiveInitialStatus,
    allowSelfClaim: input.allowSelfClaim,
    maxAssignees: input.maxAssignees,
    baseSubsidyCents: input.baseSubsidyCents,
    requireReview,
    requireClaimApproval,
    dueDate: input.dueDate,
    createdBy: admin.id,
    createdAt: now,
    updatedAt: now,
  });

  if (uniqueAssigns.size > 0) {
    const targetUsers = await db
      .select({ id: users.id })
      .from(users)
      .where(
        and(
          inArray(users.id, Array.from(uniqueAssigns.keys())),
          eq(users.isActive, true)
        )
      );
    const validUserIds = new Set(targetUsers.map((u) => u.id));

    for (const [uid, item] of uniqueAssigns.entries()) {
      if (!validUserIds.has(uid)) continue;
      const effectiveCents = computeEffectiveSubsidyCents(
        input.baseSubsidyCents,
        item.memberSubsidyCents,
        item.memberSubsidyMode
      );
      await db.insert(taskAssignments).values({
        id: crypto.randomUUID(),
        taskId,
        userId: uid,
        assignType: 'admin_assign',
        status: 'in_progress',
        memberSubsidyMode: item.memberSubsidyMode,
        memberSubsidyCents: item.memberSubsidyCents,
        memberSubsidyNote: item.memberSubsidyNote,
        effectiveSubsidyCents: effectiveCents,
        submissionNote: '',
        reviewNote: '',
        settlementStatus: 'pending',
        claimedAt: now,
        updatedAt: now,
      });
    }
  }

  await writeAuditLog(db, {
    actorId: admin.id,
    entityType: 'task',
    entityId: taskId,
    action: 'create_task',
    detail: {
      title: input.title,
      baseSubsidyCents: input.baseSubsidyCents,
      requireReview,
      initialAssigneeCount: uniqueAssigns.size,
    },
  });

  const createdRow = (await db.select().from(tasks).where(eq(tasks.id, taskId)).limit(1))[0]!;
  const [summary] = await buildTaskSummaries(
    db,
    [createdRow],
    admin,
    settings.show_member_subsidy_publicly
  );
  return c.json({ task: summary }, 201);
});

const updateTaskSchema = z.object({
  title: z.string().trim().min(1).max(150).optional(),
  description: z.string().max(10000).optional(),
  category: z.string().trim().min(1).max(40).optional(),
  priority: z.enum(['low', 'medium', 'high', 'urgent']).optional(),
  status: z.enum(['draft', 'open', 'in_progress', 'completed', 'archived']).optional(),
  allowSelfClaim: z.boolean().optional(),
  maxAssignees: z.number().int().min(1).max(500).nullable().optional(),
  baseSubsidyCents: z.number().int().min(0).optional(),
  requireReview: z.boolean().optional(),
  requireClaimApproval: z.boolean().optional(),
  dueDate: z.number().int().nullable().optional(),
});

// 4. 管理员更新任务（含修改基础补助联动未结算记录、动态关闭验收开关自动放行待验收提交）
tasksRoutes.patch('/:id', requireAdmin, zValidator('json', updateTaskSchema), async (c) => {
  const db = c.get('db');
  const admin = c.get('user')!;
  const taskId = c.req.param('id');
  const patch = c.req.valid('json');

  const existing = (await db.select().from(tasks).where(eq(tasks.id, taskId)).limit(1))[0];
  if (!existing) {
    return c.json({ error: '任务不存在' }, 404);
  }

  if (patch.maxAssignees !== undefined && patch.maxAssignees !== null) {
    const activeRows = await db
      .select({ id: taskAssignments.id })
      .from(taskAssignments)
      .where(
        and(eq(taskAssignments.taskId, taskId), ne(taskAssignments.status, 'cancelled'))
      );
    if (patch.maxAssignees < activeRows.length) {
      return c.json(
        {
          error: `新的人数上限 (${patch.maxAssignees}) 不能小于当前已参与人数 (${activeRows.length})`,
        },
        400
      );
    }
  }

  const now = Date.now();
  const nextBaseSubsidy = patch.baseSubsidyCents ?? existing.baseSubsidyCents;
  const nextRequireReview = patch.requireReview ?? existing.requireReview;

  await db
    .update(tasks)
    .set({
      ...patch,
      updatedAt: now,
    })
    .where(eq(tasks.id, taskId));

  // 若任务基础补助发生变更，对所有尚未结算 (pending) 的参与记录重算应发补助；已结算 (settled) 的保持历史金额锁定
  if (
    patch.baseSubsidyCents !== undefined &&
    patch.baseSubsidyCents !== existing.baseSubsidyCents
  ) {
    const unsettledRows = await db
      .select()
      .from(taskAssignments)
      .where(
        and(
          eq(taskAssignments.taskId, taskId),
          eq(taskAssignments.settlementStatus, 'pending')
        )
      );

    for (const row of unsettledRows) {
      const recomputed = computeEffectiveSubsidyCents(
        nextBaseSubsidy,
        row.memberSubsidyCents,
        row.memberSubsidyMode as MemberSubsidyMode
      );
      await db
        .update(taskAssignments)
        .set({ effectiveSubsidyCents: recomputed, updatedAt: now })
        .where(eq(taskAssignments.id, row.id));
    }
  }

  // 若管理员将该任务的“需要验收”开关从开启改为关闭，将当前处于“待验收 (submitted)”的提交自动放行完成
  if (existing.requireReview && !nextRequireReview) {
    await db
      .update(taskAssignments)
      .set({
        status: 'completed',
        completedAt: now,
        reviewNote: '任务已切换为免验收模式，系统自动确认完成',
        reviewedBy: admin.id,
        reviewedAt: now,
        updatedAt: now,
      })
      .where(
        and(eq(taskAssignments.taskId, taskId), eq(taskAssignments.status, 'submitted'))
      );
  }

  await writeAuditLog(db, {
    actorId: admin.id,
    entityType: 'task',
    entityId: taskId,
    action: 'update_task',
    detail: patch as Record<string, unknown>,
  });

  const settings = await getSystemSettings(db);
  const updatedRow = (await db.select().from(tasks).where(eq(tasks.id, taskId)).limit(1))[0]!;
  const [summary] = await buildTaskSummaries(
    db,
    [updatedRow],
    admin,
    settings.show_member_subsidy_publicly
  );
  return c.json({ task: summary });
});

// 5. 管理员删除任务（有已结算补助记录时保护账单安全）
tasksRoutes.delete('/:id', requireAdmin, async (c) => {
  const db = c.get('db');
  const admin = c.get('user')!;
  const taskId = c.req.param('id');

  const existing = (await db.select().from(tasks).where(eq(tasks.id, taskId)).limit(1))[0];
  if (!existing) {
    return c.json({ error: '任务不存在' }, 404);
  }

  const settledRows = await db
    .select({ id: taskAssignments.id })
    .from(taskAssignments)
    .where(
      and(
        eq(taskAssignments.taskId, taskId),
        eq(taskAssignments.settlementStatus, 'settled')
      )
    )
    .limit(1);

  if (settledRows.length > 0) {
    return c.json(
      {
        error: '该任务下存在已结算发放的补助记录，为保证财务台账完整无法物理删除，请将其状态设为“已归档”',
      },
      409
    );
  }

  await db.delete(tasks).where(eq(tasks.id, taskId));
  await writeAuditLog(db, {
    actorId: admin.id,
    entityType: 'task',
    entityId: taskId,
    action: 'delete_task',
    detail: { title: existing.title },
  });

  return c.json({ ok: true });
});

const assignMembersSchema = z.object({
  assignments: z.array(initialAssignItemSchema).min(1, '请至少选择一位成员'),
});

// 6. 管理员向已有任务指派成员（可同步配置针对成员的个人补助）
tasksRoutes.post(
  '/:id/assign',
  requireAdmin,
  zValidator('json', assignMembersSchema),
  async (c) => {
    const db = c.get('db');
    const admin = c.get('user')!;
    const taskId = c.req.param('id');
    const { assignments: requested } = c.req.valid('json');

    const taskRow = (await db.select().from(tasks).where(eq(tasks.id, taskId)).limit(1))[0];
    if (!taskRow) {
      return c.json({ error: '任务不存在' }, 404);
    }
    if (taskRow.status === 'archived') {
      return c.json({ error: '已归档任务无法继续指派成员' }, 400);
    }

    const existingRows = await db
      .select()
      .from(taskAssignments)
      .where(eq(taskAssignments.taskId, taskId));
    const existingByUser = new Map(existingRows.map((r) => [r.userId, r]));

    const activeCount = existingRows.filter((r) => r.status !== 'cancelled').length;
    const newlyAddedUsers = requested.filter((item) => {
      const ex = existingByUser.get(item.userId);
      return !ex || ex.status === 'cancelled';
    });

    if (
      taskRow.maxAssignees !== null &&
      activeCount + newlyAddedUsers.length > taskRow.maxAssignees
    ) {
      return c.json(
        {
          error: `超出任务人数上限 (${taskRow.maxAssignees})，当前已参与 ${activeCount} 人，请先上调任务人数上限`,
        },
        400
      );
    }

    const now = Date.now();
    for (const item of requested) {
      const targetUser = (
        await db
          .select()
          .from(users)
          .where(and(eq(users.id, item.userId), eq(users.isActive, true)))
          .limit(1)
      )[0];
      if (!targetUser) continue;

      const effectiveCents = computeEffectiveSubsidyCents(
        taskRow.baseSubsidyCents,
        item.memberSubsidyCents,
        item.memberSubsidyMode
      );

      const existingRow = existingByUser.get(item.userId);
      if (!existingRow) {
        await db.insert(taskAssignments).values({
          id: crypto.randomUUID(),
          taskId,
          userId: item.userId,
          assignType: 'admin_assign',
          status: 'in_progress',
          memberSubsidyMode: item.memberSubsidyMode,
          memberSubsidyCents: item.memberSubsidyCents,
          memberSubsidyNote: item.memberSubsidyNote,
          effectiveSubsidyCents: effectiveCents,
          submissionNote: '',
          reviewNote: '',
          settlementStatus: 'pending',
          claimedAt: now,
          updatedAt: now,
        });
      } else if (existingRow.status === 'cancelled') {
        await db
          .update(taskAssignments)
          .set({
            assignType: 'admin_assign',
            status: 'in_progress',
            memberSubsidyMode: item.memberSubsidyMode,
            memberSubsidyCents: item.memberSubsidyCents,
            memberSubsidyNote: item.memberSubsidyNote,
            effectiveSubsidyCents: effectiveCents,
            submissionNote: '',
            reviewNote: '',
            reviewedBy: null,
            reviewedAt: null,
            settlementStatus: 'pending',
            settledAt: null,
            settledBy: null,
            claimedAt: now,
            completedAt: null,
            updatedAt: now,
          })
          .where(eq(taskAssignments.id, existingRow.id));
      } else if (existingRow.settlementStatus !== 'settled') {
        // 已在任务中但未结算：允许通过指派接口直接更新其个人补助
        await db
          .update(taskAssignments)
          .set({
            memberSubsidyMode: item.memberSubsidyMode,
            memberSubsidyCents: item.memberSubsidyCents,
            memberSubsidyNote: item.memberSubsidyNote,
            effectiveSubsidyCents: effectiveCents,
            updatedAt: now,
          })
          .where(eq(taskAssignments.id, existingRow.id));
      }
    }

    if (taskRow.status === 'open') {
      await db
        .update(tasks)
        .set({ status: 'in_progress', updatedAt: now })
        .where(eq(tasks.id, taskId));
    }

    await writeAuditLog(db, {
      actorId: admin.id,
      entityType: 'task',
      entityId: taskId,
      action: 'admin_assign_members',
      detail: { count: requested.length },
    });

    return c.json({ ok: true });
  }
);

// 7. 成员自主认领任务（采用 D1 单条原子条件 SQL 防止超额并发认领）
tasksRoutes.post('/:id/claim', requireAuth, async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const taskId = c.req.param('id');

  const taskRow = (await db.select().from(tasks).where(eq(tasks.id, taskId)).limit(1))[0];
  if (!taskRow) {
    return c.json({ error: '任务不存在' }, 404);
  }
  if (!taskRow.allowSelfClaim) {
    return c.json({ error: '该任务仅限管理员指派，不支持自主认领' }, 403);
  }
  if (taskRow.status !== 'open' && taskRow.status !== 'in_progress') {
    return c.json({ error: '当前任务状态不支持认领' }, 400);
  }

  const existing = (
    await db
      .select()
      .from(taskAssignments)
      .where(and(eq(taskAssignments.taskId, taskId), eq(taskAssignments.userId, user.id)))
      .limit(1)
  )[0];

  if (existing && existing.status !== 'cancelled') {
    return c.json({ error: '您已认领或被指派了该任务，无需重复认领' }, 409);
  }

  const now = Date.now();
  const initialStatus: AssignmentStatus = taskRow.requireClaimApproval
    ? 'pending_claim'
    : 'in_progress';
  const effectiveSubsidy = computeEffectiveSubsidyCents(taskRow.baseSubsidyCents, 0, 'addon');
  const maxQuota = taskRow.maxAssignees ?? 999999;

  if (existing && existing.status === 'cancelled') {
    // 原子更新已取消的历史记录，确保活跃人数小于上限
    const stmt = c.env.DB.prepare(
      `UPDATE task_assignments
       SET assign_type = 'self_claim',
           status = ?,
           member_subsidy_mode = 'addon',
           member_subsidy_cents = 0,
           member_subsidy_note = '',
           effective_subsidy_cents = ?,
           submission_note = '',
           review_note = '',
           reviewed_by = NULL,
           reviewed_at = NULL,
           settlement_status = 'pending',
           settled_at = NULL,
           settled_by = NULL,
           claimed_at = ?,
           completed_at = NULL,
           updated_at = ?
       WHERE id = ?
         AND status = 'cancelled'
         AND (SELECT COUNT(*) FROM task_assignments WHERE task_id = ? AND status != 'cancelled') < ?`
    );
    const res = await stmt
      .bind(initialStatus, effectiveSubsidy, now, now, existing.id, taskId, maxQuota)
      .run();

    if (!res.meta.changes) {
      return c.json({ error: '该任务名额已满，无法认领' }, 409);
    }
  } else {
    const newId = crypto.randomUUID();
    const stmt = c.env.DB.prepare(
      `INSERT INTO task_assignments (
         id, task_id, user_id, assign_type, status,
         member_subsidy_mode, member_subsidy_cents, member_subsidy_note, effective_subsidy_cents,
         submission_note, review_note, settlement_status, claimed_at, updated_at
       )
       SELECT ?, ?, ?, 'self_claim', ?, 'addon', 0, '', ?, '', '', 'pending', ?, ?
       WHERE (SELECT COUNT(*) FROM task_assignments WHERE task_id = ? AND status != 'cancelled') < ?`
    );
    const res = await stmt
      .bind(newId, taskId, user.id, initialStatus, effectiveSubsidy, now, now, taskId, maxQuota)
      .run();

    if (!res.meta.changes) {
      return c.json({ error: '该任务名额已满，无法认领' }, 409);
    }
  }

  if (taskRow.status === 'open' && initialStatus === 'in_progress') {
    await db
      .update(tasks)
      .set({ status: 'in_progress', updatedAt: now })
      .where(eq(tasks.id, taskId));
  }

  await writeAuditLog(db, {
    actorId: user.id,
    entityType: 'task',
    entityId: taskId,
    action: 'self_claim_task',
    detail: { initialStatus },
  });

  return c.json({
    ok: true,
    status: initialStatus,
    requireClaimApproval: taskRow.requireClaimApproval,
  });
});

export { ACTIVE_ASSIGNMENT_STATUSES, sql };
