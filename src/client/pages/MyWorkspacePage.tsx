import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Coins,
  ExternalLink,
  Send,
  ShieldCheck,
  Wallet,
  Zap,
} from 'lucide-react';
import {
  apiFetch,
  ASSIGNMENT_STATUS_META,
  formatDateTime,
} from '../lib/api';
import { useApp } from '../context/AppContext';
import { formatCurrency } from '@shared/subsidy';
import { TaskDetailDrawer } from '../components/TaskDetailDrawer';
import type { MySubsidyOverview, MySubsidyRecord } from '@shared/types';

export function MyWorkspacePage() {
  const { notify } = useApp();
  const [overview, setOverview] = useState<MySubsidyOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);

  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<MySubsidyOverview>('/api/subsidies/my');
      setOverview(res);
      const initialNotes: Record<string, string> = {};
      for (const r of res.records) {
        initialNotes[r.assignmentId] = r.submissionNote || '';
      }
      setNoteDrafts(initialNotes);
    } catch (err) {
      notify(err instanceof Error ? err.message : '加载个人工作台失败', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleQuickSubmit = async (record: MySubsidyRecord) => {
    setSubmittingId(record.assignmentId);
    try {
      const res = await apiFetch<{ autoCompleted: boolean }>(
        `/api/assignments/${record.assignmentId}/submit`,
        {
          method: 'POST',
          body: JSON.stringify({
            submissionNote: noteDrafts[record.assignmentId] ?? '',
          }),
        }
      );
      notify(
        res.autoCompleted
          ? '任务已免验收自动完成，补助已进入待发放账单！'
          : '任务成果已提交，请等待管理员验收'
      );
      await loadData();
    } catch (err) {
      notify(err instanceof Error ? err.message : '提交失败', 'error');
    } finally {
      setSubmittingId(null);
    }
  };

  if (loading || !overview) {
    return (
      <div className="py-16 text-center text-sm text-slate-500">
        正在加载我的任务与补助账单...
      </div>
    );
  }

  const activeTasks = overview.records.filter(
    (r) =>
      r.assignmentStatus === 'in_progress' ||
      r.assignmentStatus === 'revision_needed' ||
      r.assignmentStatus === 'submitted' ||
      r.assignmentStatus === 'pending_claim'
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">我的任务与补助中心</h1>
        <p className="text-sm text-slate-500 mt-0.5">
          推进进行中的工作室任务，随时查看任务基础补助、针对您的个人专属补助及结算进度
        </p>
      </div>

      {/* Subsidy Overview Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs space-y-1.5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>进行中预计补助</span>
            <Clock className="w-4 h-4 text-blue-500" />
          </div>
          <div className="text-2xl font-extrabold text-slate-900">
            {formatCurrency(overview.inProgressEstimatedCents)}
          </div>
          <p className="text-[11px] text-slate-400">完成并通过验收后自动转入待发放</p>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-amber-200 bg-gradient-to-br from-white to-amber-50/40 shadow-xs space-y-1.5">
          <div className="flex items-center justify-between text-xs font-semibold text-amber-800">
            <span>已完成 · 待发放补助</span>
            <Coins className="w-4 h-4 text-amber-600" />
          </div>
          <div className="text-2xl font-extrabold text-amber-700">
            {formatCurrency(overview.pendingSettlementCents)}
          </div>
          <p className="text-[11px] text-amber-700/80">已确认完成，等待工作室财务统一结算</p>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-emerald-200 bg-gradient-to-br from-white to-emerald-50/40 shadow-xs space-y-1.5">
          <div className="flex items-center justify-between text-xs font-semibold text-emerald-800">
            <span>历史累计已结算发放</span>
            <Wallet className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-2xl font-extrabold text-emerald-700">
            {formatCurrency(overview.settledTotalCents)}
          </div>
          <p className="text-[11px] text-emerald-700/80">工作室已实际发放完毕的补助总额</p>
        </div>
      </div>

      {/* Active Tasks Action Section */}
      <div className="space-y-3">
        <h2 className="text-base font-bold text-slate-900">
          当前执行中的任务 ({activeTasks.length})
        </h2>

        {activeTasks.length === 0 ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-sm text-slate-500">
            当前没有正在执行的任务，可前往「任务大厅」认领新任务
          </div>
        ) : (
          <div className="space-y-3">
            {activeTasks.map((item) => {
              const canSubmit =
                item.assignmentStatus === 'in_progress' ||
                item.assignmentStatus === 'revision_needed';

              return (
                <div
                  key={item.assignmentId}
                  className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3 shadow-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`px-2.5 py-0.5 text-xs font-semibold rounded-full border ${
                          ASSIGNMENT_STATUS_META[item.assignmentStatus].badge
                        }`}
                      >
                        {ASSIGNMENT_STATUS_META[item.assignmentStatus].label}
                      </span>
                      <span className="px-2 py-0.5 text-xs rounded-full bg-slate-100 text-slate-600">
                        {item.taskCategory}
                      </span>
                      {item.taskRequireReview ? (
                        <span className="inline-flex items-center gap-1 text-xs text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded-full">
                          <ShieldCheck className="w-3 h-3" />
                          需验收
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-xs text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full">
                          <Zap className="w-3 h-3" />
                          免验收直通
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => setSelectedTaskId(item.taskId)}
                        className="text-base font-bold text-slate-900 hover:text-indigo-600 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <span>{item.taskTitle}</span>
                        <ExternalLink className="w-3.5 h-3.5 text-slate-400" />
                      </button>
                    </div>

                    <div className="text-right">
                      <span className="text-sm font-extrabold text-indigo-700">
                        预计实得 {formatCurrency(item.effectiveSubsidyCents)}
                      </span>
                      <div className="text-[11px] text-slate-500">
                        {item.memberSubsidyMode === 'override'
                          ? `独立个人核定 ${formatCurrency(item.memberSubsidyCents)}`
                          : `任务基础 ${formatCurrency(item.baseSubsidyCents)}${
                              item.memberSubsidyCents !== 0
                                ? ` ${item.memberSubsidyCents > 0 ? '+' : ''} 个人 ${formatCurrency(
                                    item.memberSubsidyCents
                                  )}`
                                : ''
                            }`}
                      </div>
                    </div>
                  </div>

                  {item.memberSubsidyNote && (
                    <div className="text-xs text-indigo-700 bg-indigo-50/70 px-3 py-1.5 rounded-lg">
                      针对您的个人补助备注：{item.memberSubsidyNote}
                    </div>
                  )}

                  {item.reviewNote && (
                    <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-900 flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                      <div>
                        <span className="font-semibold">管理员退回修改意见：</span>
                        {item.reviewNote}
                      </div>
                    </div>
                  )}

                  {canSubmit && (
                    <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
                      <input
                        type="text"
                        value={noteDrafts[item.assignmentId] ?? ''}
                        onChange={(e) =>
                          setNoteDrafts((prev) => ({
                            ...prev,
                            [item.assignmentId]: e.target.value,
                          }))
                        }
                        placeholder="输入交付说明、设计稿或代码 PR 链接..."
                        className="flex-1 px-3.5 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                      <button
                        type="button"
                        disabled={submittingId === item.assignmentId}
                        onClick={() => void handleQuickSubmit(item)}
                        className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 flex items-center justify-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-50"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>
                          {item.taskRequireReview
                            ? '提交管理员验收'
                            : '标记完成 (免验收)'}
                        </span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Personal Subsidy Statement Table */}
      <div className="space-y-3">
        <h2 className="text-base font-bold text-slate-900">我的补助明细流水单</h2>
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-500">
                  <th className="py-3 px-4">任务名称</th>
                  <th className="py-3 px-4">执行状态</th>
                  <th className="py-3 px-4">任务基础补助</th>
                  <th className="py-3 px-4">针对我的个人补助</th>
                  <th className="py-3 px-4">实得合计</th>
                  <th className="py-3 px-4">结算状态</th>
                  <th className="py-3 px-4">完成时间</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {overview.records.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-400 text-xs">
                      暂无任务及补助记录
                    </td>
                  </tr>
                ) : (
                  overview.records.map((r) => (
                    <tr
                      key={r.assignmentId}
                      onClick={() => setSelectedTaskId(r.taskId)}
                      className="hover:bg-slate-50/80 cursor-pointer"
                    >
                      <td className="py-3 px-4 font-semibold text-slate-900">
                        {r.taskTitle}
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`px-2 py-0.5 text-xs font-medium rounded-full border ${
                            ASSIGNMENT_STATUS_META[r.assignmentStatus].badge
                          }`}
                        >
                          {ASSIGNMENT_STATUS_META[r.assignmentStatus].label}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-slate-600">
                        {formatCurrency(r.baseSubsidyCents)}
                      </td>
                      <td className="py-3 px-4">
                        {r.memberSubsidyMode === 'override' ? (
                          <span className="text-indigo-700 font-medium">
                            独立定价 {formatCurrency(r.memberSubsidyCents)}
                          </span>
                        ) : r.memberSubsidyCents !== 0 ? (
                          <span
                            className={
                              r.memberSubsidyCents > 0
                                ? 'text-emerald-700 font-medium'
                                : 'text-rose-600 font-medium'
                            }
                          >
                            {r.memberSubsidyCents > 0 ? '+' : ''}
                            {formatCurrency(r.memberSubsidyCents)}
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                        {r.memberSubsidyNote && (
                          <span className="block text-[11px] text-slate-400">
                            {r.memberSubsidyNote}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 font-bold text-slate-900">
                        {formatCurrency(r.effectiveSubsidyCents)}
                      </td>
                      <td className="py-3 px-4">
                        {r.assignmentStatus !== 'completed' ? (
                          <span className="text-xs text-slate-400">未达结算条件</span>
                        ) : r.settlementStatus === 'settled' ? (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full">
                            <CheckCircle2 className="w-3 h-3" />
                            已发放
                          </span>
                        ) : (
                          <span className="text-xs font-semibold text-amber-700 bg-amber-50 px-2 py-0.5 rounded-full">
                            待发放
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-500">
                        {formatDateTime(r.completedAt)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <TaskDetailDrawer
        taskId={selectedTaskId}
        onClose={() => setSelectedTaskId(null)}
        onUpdated={() => void loadData()}
      />
    </div>
  );
}
