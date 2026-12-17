import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import { and, desc, eq, inArray, ne } from 'drizzle-orm';
import { taskAssignments, tasks, users } from '../db/schema';
import { writeAuditLog } from '../db/client';
import { requireAdmin, requireAuth } from '../middleware/auth';
import { centsToYuanString, type MemberSubsidyMode } from '@shared/subsidy';
import type { HonoEnv } from '../types';
import type {
  AdminLedgerRecord,
  AdminMemberSubsidySummary,
  AssignmentStatus,
  MySubsidyOverview,
  MySubsidyRecord,
  SettlementStatus,
} from '@shared/types';

export const subsidiesRoutes = new Hono<HonoEnv>();

// 1. 当前成员查看自己的补助统计与明细流水
subsidiesRoutes.get('/my', requireAuth, async (c) => {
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

  let inProgressEstimatedCents = 0;
  let pendingSettlementCents = 0;
  let settledTotalCents = 0;

  const records: MySubsidyRecord[] = rows.map(({ assignment, task }) => {
    if (assignment.status === 'completed') {
      if (assignment.settlementStatus === 'settled') {
        settledTotalCents += assignment.effectiveSubsidyCents;
      } else if (assignment.settlementStatus === 'pending') {
        pendingSettlementCents += assignment.effectiveSubsidyCents;
      }
    } else if (
      assignment.status === 'in_progress' ||
      assignment.status === 'submitted' ||
      assignment.status === 'revision_needed'
    ) {
      inProgressEstimatedCents += assignment.effectiveSubsidyCents;
    }

    return {
      assignmentId: assignment.id,
      taskId: task.id,
      taskTitle: task.title,
      taskCategory: task.category,
      taskRequireReview: task.requireReview,
      assignmentStatus: assignment.status as AssignmentStatus,
      baseSubsidyCents: task.baseSubsidyCents,
      memberSubsidyMode: assignment.memberSubsidyMode as MemberSubsidyMode,
      memberSubsidyCents: assignment.memberSubsidyCents,
      memberSubsidyNote: assignment.memberSubsidyNote,
      effectiveSubsidyCents: assignment.effectiveSubsidyCents,
      settlementStatus: assignment.settlementStatus as SettlementStatus,
      claimedAt: assignment.claimedAt,
      completedAt: assignment.completedAt ?? null,
      settledAt: assignment.settledAt ?? null,
      submissionNote: assignment.submissionNote,
      reviewNote: assignment.reviewNote,
    };
  });

  const overview: MySubsidyOverview = {
    inProgressEstimatedCents,
    pendingSettlementCents,
    settledTotalCents,
    records,
  };

  return c.json(overview);
});

async function queryCompletedLedger(
  db: HonoEnv['Variables']['db'],
  filters: { userId?: string; settlementStatus?: string; month?: string }
): Promise<AdminLedgerRecord[]> {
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
    .where(eq(taskAssignments.status, 'completed'))
    .orderBy(desc(taskAssignments.completedAt));

  let records: AdminLedgerRecord[] = rows.map(({ assignment, task, member }) => ({
    assignmentId: assignment.id,
    taskId: task.id,
    taskTitle: task.title,
    taskCategory: task.category,
    taskRequireReview: task.requireReview,
    assignmentStatus: assignment.status as AssignmentStatus,
    baseSubsidyCents: task.baseSubsidyCents,
    memberSubsidyMode: assignment.memberSubsidyMode as MemberSubsidyMode,
    memberSubsidyCents: assignment.memberSubsidyCents,
    memberSubsidyNote: assignment.memberSubsidyNote,
    effectiveSubsidyCents: assignment.effectiveSubsidyCents,
    settlementStatus: assignment.settlementStatus as SettlementStatus,
    claimedAt: assignment.claimedAt,
    completedAt: assignment.completedAt ?? null,
    settledAt: assignment.settledAt ?? null,
    submissionNote: assignment.submissionNote,
    reviewNote: assignment.reviewNote,
    userId: member.id,
    username: member.username,
    displayName: member.displayName,
    email: member.email ?? null,
  }));

  if (filters.userId && filters.userId !== 'all') {
    records = records.filter((r) => r.userId === filters.userId);
  }
  if (filters.settlementStatus && filters.settlementStatus !== 'all') {
    records = records.filter((r) => r.settlementStatus === filters.settlementStatus);
  }
  if (filters.month && /^\d{4}-\d{2}$/.test(filters.month)) {
    records = records.filter((r) => {
      if (!r.completedAt) return false;
      const d = new Date(r.completedAt);
      const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      return ym === filters.month;
    });
  }

  return records;
}

// 2. 管理员全局补助台账（按成员聚合 + 逐笔明细）
subsidiesRoutes.get('/ledger', requireAdmin, async (c) => {
  const db = c.get('db');
  const records = await queryCompletedLedger(db, {
    userId: c.req.query('userId'),
    settlementStatus: c.req.query('settlementStatus'),
    month: c.req.query('month'),
  });

  const memberMap = new Map<string, AdminMemberSubsidySummary>();
  let totalPendingCents = 0;
  let totalSettledCents = 0;

  for (const r of records) {
    if (r.settlementStatus === 'pending') {
      totalPendingCents += r.effectiveSubsidyCents;
    } else if (r.settlementStatus === 'settled') {
      totalSettledCents += r.effectiveSubsidyCents;
    }

    const existing = memberMap.get(r.userId) ?? {
      userId: r.userId,
      username: r.username,
      displayName: r.displayName,
      email: r.email,
      completedTaskCount: 0,
      pendingSettlementCents: 0,
      settledTotalCents: 0,
    };

    existing.completedTaskCount += 1;
    if (r.settlementStatus === 'pending') {
      existing.pendingSettlementCents += r.effectiveSubsidyCents;
    } else if (r.settlementStatus === 'settled') {
      existing.settledTotalCents += r.effectiveSubsidyCents;
    }
    memberMap.set(r.userId, existing);
  }

  return c.json({
    totalPendingCents,
    totalSettledCents,
    summaryByMember: Array.from(memberMap.values()).sort(
      (a, b) => b.pendingSettlementCents - a.pendingSettlementCents
    ),
    records,
  });
});

const settleBatchSchema = z.object({
  assignmentIds: z.array(z.string().min(1)).min(1, '请至少选择一条记录'),
  action: z.enum(['settle', 'unsettle']).default('settle'),
});

// 3. 管理员批量标记已结算发放（或撤销结算）
subsidiesRoutes.post(
  '/settle',
  requireAdmin,
  zValidator('json', settleBatchSchema),
  async (c) => {
    const db = c.get('db');
    const admin = c.get('user')!;
    const { assignmentIds, action } = c.req.valid('json');

    const now = Date.now();
    if (action === 'settle') {
      await db
        .update(taskAssignments)
        .set({
          settlementStatus: 'settled',
          settledAt: now,
          settledBy: admin.id,
          updatedAt: now,
        })
        .where(
          and(
            inArray(taskAssignments.id, assignmentIds),
            eq(taskAssignments.status, 'completed')
          )
        );
    } else {
      await db
        .update(taskAssignments)
        .set({
          settlementStatus: 'pending',
          settledAt: null,
          settledBy: null,
          updatedAt: now,
        })
        .where(
          and(
            inArray(taskAssignments.id, assignmentIds),
            eq(taskAssignments.status, 'completed')
          )
        );
    }

    await writeAuditLog(db, {
      actorId: admin.id,
      entityType: 'subsidy_batch',
      entityId: assignmentIds[0]!,
      action: action === 'settle' ? 'batch_settle' : 'batch_unsettle',
      detail: { count: assignmentIds.length, assignmentIds },
    });

    return c.json({ ok: true });
  }
);

function escapeCsvField(val: string | number | null | undefined): string {
  const s = val === null || val === undefined ? '' : String(val);
  if (s.includes('"') || s.includes(',') || s.includes('\n') || s.includes('\r')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

// 4. 导出 CSV 财务补助报表（带 UTF-8 BOM 兼容 Excel 直接打开中文）
subsidiesRoutes.get('/export', requireAdmin, async (c) => {
  const db = c.get('db');
  const records = await queryCompletedLedger(db, {
    userId: c.req.query('userId'),
    settlementStatus: c.req.query('settlementStatus'),
    month: c.req.query('month'),
  });

  const headers = [
    '成员姓名',
    '用户名',
    '邮箱',
    '任务名称',
    '分类',
    '任务基础补助(元)',
    '成员个人补助模式',
    '成员个人补助(元)',
    '个人补助说明',
    '最终应发补助(元)',
    '结算状态',
    '完成时间',
    '结算时间',
  ];

  const lines = [headers.join(',')];
  for (const r of records) {
    const row = [
      r.displayName,
      r.username,
      r.email ?? '',
      r.taskTitle,
      r.taskCategory,
      centsToYuanString(r.baseSubsidyCents),
      r.memberSubsidyMode === 'override' ? '独立覆盖' : '基础叠加',
      centsToYuanString(r.memberSubsidyCents),
      r.memberSubsidyNote,
      centsToYuanString(r.effectiveSubsidyCents),
      r.settlementStatus === 'settled' ? '已结算' : '待结算',
      r.completedAt ? new Date(r.completedAt).toISOString() : '',
      r.settledAt ? new Date(r.settledAt).toISOString() : '',
    ].map(escapeCsvField);
    lines.push(row.join(','));
  }

  const csvWithBom = '\uFEFF' + lines.join('\r\n');
  const dateStr = new Date().toISOString().slice(0, 10);

  return new Response(csvWithBom, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="studio-subsidies-${dateStr}.csv"`,
    },
  });
});
