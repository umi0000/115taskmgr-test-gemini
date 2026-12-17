import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import { and, desc, eq, inArray, ne } from 'drizzle-orm';
import { taskAssignments, tasks, users } from '../db/schema';
import { writeAuditLog } from '../db/client';
import { requireAdmin, requireAuth } from '../middleware/auth';
import { computeEffectiveSubsidyCents, type MemberSubsidyMode } from '@shared/subsidy';
import type { HonoEnv } from '../types';
import type { AssignmentStatus, SettlementStatus, TaskPriority } from '@shared/types';

export const assignmentsRoutes = new Hono<HonoEnv>();

// 1. 当前成员获取自己的全部活跃/历史任务列表
assignmentsRoutes.get('/my', requireAuth, async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;

  const rows = await db
    .select({
      assignment: taskAssignments,
      task: tasks,
    })
    .from(taskAssignments)
    .innerJoin(tasks, eq(taskAssignments.taskId, tasks.id))
    .where(and(eq(taskAssignments.userId, user.id), ne(taskAssignments.status, 'cancelled')))
    .orderBy(desc(taskAssignments.updatedAt));

  const items = rows.map(({ assignment, task }) => ({
    assignmentId: assignment.id,
    taskId: task.id,
    taskTitle: task.title,
    taskDescription: task.description,
    taskCategory: task.category,
    taskPriority: task.priority as TaskPriority,
    taskRequireReview: task.requireReview,
    dueDate: task.dueDate ?? null,
    assignType: assignment.assignType,
    status: assignment.status as AssignmentStatus,
    baseSubsidyCents: task.baseSubsidyCents,
    memberSubsidyMode: assignment.memberSubsidyMode as MemberSubsidyMode,
    memberSubsidyCents: assignment.memberSubsidyCents,
    memberSubsidyNote: assignment.memberSubsidyNote,
    effectiveSubsidyCents: assignment.effectiveSubsidyCents,
    submissionNote: assignment.submissionNote,
    reviewNote: assignment.reviewNote,
    settlementStatus: assignment.settlementStatus as SettlementStatus,
    claimedAt: assignment.claimedAt,
    completedAt: assignment.completedAt ?? null,
    settledAt: assignment.settledAt ?? null,
    updatedAt: assignment.updatedAt,
  }));

  return c.json({ items });
});

// 2. 管理员获取待验收成果 & 待审批认领队列
assignmentsRoutes.get('/review-queue', requireAdmin, async (c) => {
  const db = c.get('db');

  const rows = await db
    .select({
      assignment: taskAssignments,
      task: tasks,
      member: {
        id: users.id,
        username: users.username,
        displayName: users.displayName,
        email: users.email,
      },
    })
    .from(taskAssignments)
    .innerJoin(tasks, eq(taskAssignments.taskId, tasks.id))
    .innerJoin(users, eq(taskAssignments.userId, users.id))
    .where(inArray(taskAssignments.status, ['submitted', 'pending_claim']))
    .orderBy(desc(taskAssignments.updatedAt));

  const items = rows.map(({ assignment, task, member }) => ({
    assignmentId: assignment.id,
    taskId: task.id,
    taskTitle: task.title,
    taskCategory: task.category,
    taskRequireReview: task.requireReview,
    baseSubsidyCents: task.baseSubsidyCents,
    userId: member.id,
    username: member.username,
    displayName: member.displayName,
    email: member.email,
    status: assignment.status as AssignmentStatus,
    memberSubsidyMode: assignment.memberSubsidyMode as MemberSubsidyMode,
    memberSubsidyCents: assignment.memberSubsidyCents,
    memberSubsidyNote: assignment.memberSubsidyNote,
    effectiveSubsidyCents: assignment.effectiveSubsidyCents,
    submissionNote: assignment.submissionNote,
    claimedAt: assignment.claimedAt,
    updatedAt: assignment.updatedAt,
  }));

  return c.json({ items });
});

const approveClaimSchema = z.object({
  action: z.enum(['approve', 'reject']),
  note: z.string().max(500).default(''),
});

// 3. 管理员审批认领申请（当开启认领需审批开关时）
assignmentsRoutes.post(
  '/:id/approve-claim',
  requireAdmin,
  zValidator('json', approveClaimSchema),
  async (c) => {
    const db = c.get('db');
    const admin = c.get('user')!;
    const assignmentId = c.req.param('id');
    const { action, note } = c.req.valid('json');

    const row = (
      await db
        .select()
        .from(taskAssignments)
        .where(eq(taskAssignments.id, assignmentId))
        .limit(1)
    )[0];

    if (!row) {
      return c.json({ error: '认领记录不存在' }, 404);
    }
    if (row.status !== 'pending_claim') {
      return c.json({ error: '当前记录不在待审批认领状态' }, 400);
    }

    const now = Date.now();
    const nextStatus: AssignmentStatus = action === 'approve' ? 'in_progress' : 'cancelled';

    await db
      .update(taskAssignments)
      .set({
        status: nextStatus,
        reviewNote: note,
        reviewedBy: admin.id,
        reviewedAt: now,
        updatedAt: now,
      })
      .where(eq(taskAssignments.id, assignmentId));

    if (action === 'approve') {
      await db
        .update(tasks)
        .set({ status: 'in_progress', updatedAt: now })
        .where(and(eq(tasks.id, row.taskId), eq(tasks.status, 'open')));
    }

    await writeAuditLog(db, {
      actorId: admin.id,
      entityType: 'assignment',
      entityId: assignmentId,
      action: `claim_${action}`,
      detail: { note },
    });

    return c.json({ ok: true, status: nextStatus });
  }
);

const updateMemberSubsidySchema = z.object({
  memberSubsidyMode: z.enum(['addon', 'override']),
  memberSubsidyCents: z.number().int(),
  memberSubsidyNote: z.string().max(300).default(''),
});

// 4. 管理员单独调整某位参与成员的个人补助（支持叠加奖励/扣减 或 独立覆盖定价）
assignmentsRoutes.patch(
  '/:id/subsidy',
  requireAdmin,
  zValidator('json', updateMemberSubsidySchema),
  async (c) => {
    const db = c.get('db');
    const admin = c.get('user')!;
    const assignmentId = c.req.param('id');
    const input = c.req.valid('json');

    const joined = (
      await db
        .select({ assignment: taskAssignments, task: tasks })
        .from(taskAssignments)
        .innerJoin(tasks, eq(taskAssignments.taskId, tasks.id))
        .where(eq(taskAssignments.id, assignmentId))
        .limit(1)
    )[0];

    if (!joined) {
      return c.json({ error: '参与记录不存在' }, 404);
    }
    if (joined.assignment.settlementStatus === 'settled') {
      return c.json({ error: '该笔补助已标记为已结算发放，若需修改金额请先撤销结算状态' }, 409);
    }
    if (input.memberSubsidyMode === 'override' && input.memberSubsidyCents < 0) {
      return c.json({ error: '独立覆盖模式下个人补助金额不能为负数' }, 400);
    }

    const effectiveCents = computeEffectiveSubsidyCents(
      joined.task.baseSubsidyCents,
      input.memberSubsidyCents,
      input.memberSubsidyMode
    );
    const now = Date.now();

    await db
      .update(taskAssignments)
      .set({
        memberSubsidyMode: input.memberSubsidyMode,
        memberSubsidyCents: input.memberSubsidyCents,
        memberSubsidyNote: input.memberSubsidyNote,
        effectiveSubsidyCents: effectiveCents,
        updatedAt: now,
      })
      .where(eq(taskAssignments.id, assignmentId));

    await writeAuditLog(db, {
      actorId: admin.id,
      entityType: 'assignment',
      entityId: assignmentId,
      action: 'update_member_subsidy',
      detail: {
        ...input,
        effectiveSubsidyCents: effectiveCents,
      },
    });

    return c.json({
      ok: true,
      effectiveSubsidyCents: effectiveCents,
    });
  }
);

const submitAssignmentSchema = z.object({
  submissionNote: z.string().trim().max(4000).default(''),
});

// 5. 成员提交任务成果（核心开关分支：开启验收 -> submitted；关闭验收 -> 直接 completed 并进入待结算池）
assignmentsRoutes.post(
  '/:id/submit',
  requireAuth,
  zValidator('json', submitAssignmentSchema),
  async (c) => {
    const db = c.get('db');
    const user = c.get('user')!;
    const assignmentId = c.req.param('id');
    const { submissionNote } = c.req.valid('json');

    const joined = (
      await db
        .select({ assignment: taskAssignments, task: tasks })
        .from(taskAssignments)
        .innerJoin(tasks, eq(taskAssignments.taskId, tasks.id))
        .where(eq(taskAssignments.id, assignmentId))
        .limit(1)
    )[0];

    if (!joined) {
      return c.json({ error: '任务参与记录不存在' }, 404);
    }
    if (joined.assignment.userId !== user.id) {
      return c.json({ error: '只能提交您本人认领或被指派的任务' }, 403);
    }
    if (
      joined.assignment.status !== 'in_progress' &&
      joined.assignment.status !== 'revision_needed'
    ) {
      return c.json({ error: '当前状态无法提交任务' }, 400);
    }

    const now = Date.now();
    const effectiveCents = computeEffectiveSubsidyCents(
      joined.task.baseSubsidyCents,
      joined.assignment.memberSubsidyCents,
      joined.assignment.memberSubsidyMode as MemberSubsidyMode
    );

    const nextStatus: AssignmentStatus = joined.task.requireReview ? 'submitted' : 'completed';

    await db
      .update(taskAssignments)
      .set({
        status: nextStatus,
        submissionNote,
        effectiveSubsidyCents: effectiveCents,
        completedAt: nextStatus === 'completed' ? now : null,
        updatedAt: now,
      })
      .where(eq(taskAssignments.id, assignmentId));

    await writeAuditLog(db, {
      actorId: user.id,
      entityType: 'assignment',
      entityId: assignmentId,
      action: nextStatus === 'completed' ? 'submit_auto_completed' : 'submit_for_review',
      detail: {
        taskId: joined.task.id,
        requireReview: joined.task.requireReview,
        effectiveSubsidyCents: effectiveCents,
      },
    });

    return c.json({
      ok: true,
      status: nextStatus,
      autoCompleted: !joined.task.requireReview,
      effectiveSubsidyCents: effectiveCents,
    });
  }
);

const reviewAssignmentSchema = z.object({
  action: z.enum(['approve', 'reject']),
  reviewNote: z.string().trim().max(2000).default(''),
  memberSubsidyMode: z.enum(['addon', 'override']).optional(),
  memberSubsidyCents: z.number().int().optional(),
  memberSubsidyNote: z.string().max(300).optional(),
});

// 6. 管理员验收成果（支持通过或退回修改；验收通过时支持顺手调整成员个人奖励补助）
assignmentsRoutes.post(
  '/:id/review',
  requireAdmin,
  zValidator('json', reviewAssignmentSchema),
  async (c) => {
    const db = c.get('db');
    const admin = c.get('user')!;
    const assignmentId = c.req.param('id');
    const input = c.req.valid('json');

    const joined = (
      await db
        .select({ assignment: taskAssignments, task: tasks })
        .from(taskAssignments)
        .innerJoin(tasks, eq(taskAssignments.taskId, tasks.id))
        .where(eq(taskAssignments.id, assignmentId))
        .limit(1)
    )[0];

    if (!joined) {
      return c.json({ error: '参与记录不存在' }, 404);
    }
    if (joined.assignment.status !== 'submitted') {
      return c.json({ error: '只有处于“待验收”状态的任务才能执行验收' }, 400);
    }

    const now = Date.now();
    const mode =
      input.memberSubsidyMode ?? (joined.assignment.memberSubsidyMode as MemberSubsidyMode);
    const memberCents = input.memberSubsidyCents ?? joined.assignment.memberSubsidyCents;
    const memberNote = input.memberSubsidyNote ?? joined.assignment.memberSubsidyNote;

    if (mode === 'override' && memberCents < 0) {
      return c.json({ error: '独立覆盖模式下个人补助金额不能为负数' }, 400);
    }

    const effectiveCents = computeEffectiveSubsidyCents(
      joined.task.baseSubsidyCents,
      memberCents,
      mode
    );

    const nextStatus: AssignmentStatus =
      input.action === 'approve' ? 'completed' : 'revision_needed';

    await db
      .update(taskAssignments)
      .set({
        status: nextStatus,
        reviewNote: input.reviewNote,
        reviewedBy: admin.id,
        reviewedAt: now,
        memberSubsidyMode: mode,
        memberSubsidyCents: memberCents,
        memberSubsidyNote: memberNote,
        effectiveSubsidyCents: effectiveCents,
        completedAt: nextStatus === 'completed' ? now : null,
        updatedAt: now,
      })
      .where(eq(taskAssignments.id, assignmentId));

    await writeAuditLog(db, {
      actorId: admin.id,
      entityType: 'assignment',
      entityId: assignmentId,
      action: `review_${input.action}`,
      detail: {
        reviewNote: input.reviewNote,
        effectiveSubsidyCents: effectiveCents,
      },
    });

    return c.json({
      ok: true,
      status: nextStatus,
      effectiveSubsidyCents: effectiveCents,
    });
  }
);

// 7. 成员放弃未完成任务 或 管理员移除成员指派
assignmentsRoutes.post('/:id/cancel', requireAuth, async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const assignmentId = c.req.param('id');

  const row = (
    await db
      .select()
      .from(taskAssignments)
      .where(eq(taskAssignments.id, assignmentId))
      .limit(1)
  )[0];

  if (!row) {
    return c.json({ error: '参与记录不存在' }, 404);
  }
  if (!user.isAdmin && row.userId !== user.id) {
    return c.json({ error: '无权取消他人的任务' }, 403);
  }
  if (row.settlementStatus === 'settled') {
    return c.json({ error: '已结算补助的任务记录不可取消' }, 409);
  }
  if (!user.isAdmin && (row.status === 'completed' || row.status === 'submitted')) {
    return c.json({ error: '已提交或已完成的任务无法自行放弃，请联系管理员' }, 400);
  }

  const now = Date.now();
  await db
    .update(taskAssignments)
    .set({
      status: 'cancelled',
      updatedAt: now,
    })
    .where(eq(taskAssignments.id, assignmentId));

  await writeAuditLog(db, {
    actorId: user.id,
    entityType: 'assignment',
    entityId: assignmentId,
    action: user.isAdmin && row.userId !== user.id ? 'admin_remove_assignee' : 'member_drop_task',
    detail: { taskId: row.taskId, targetUserId: row.userId },
  });

  return c.json({ ok: true });
});
