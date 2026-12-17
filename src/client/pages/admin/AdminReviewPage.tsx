import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, ClipboardCheck, RotateCcw } from 'lucide-react';
import { apiFetch, formatDateTime } from '../../lib/api';
import { useApp } from '../../context/AppContext';
import {
  centsToYuanString,
  computeEffectiveSubsidyCents,
  formatCurrency,
  yuanInputToCents,
  type MemberSubsidyMode,
} from '@shared/subsidy';
import type { AssignmentStatus } from '@shared/types';

interface ReviewQueueItem {
  assignmentId: string;
  taskId: string;
  taskTitle: string;
  taskCategory: string;
  taskRequireReview: boolean;
  baseSubsidyCents: number;
  userId: string;
  username: string;
  displayName: string;
  email: string | null;
  status: AssignmentStatus;
  memberSubsidyMode: MemberSubsidyMode;
  memberSubsidyCents: number;
  memberSubsidyNote: string;
  effectiveSubsidyCents: number;
  submissionNote: string;
  claimedAt: number;
  updatedAt: number;
}

interface ReviewDraft {
  reviewNote: string;
  mode: MemberSubsidyMode;
  memberYuan: string;
  memberNote: string;
}

export function AdminReviewPage() {
  const { notify } = useApp();
  const [items, setItems] = useState<ReviewQueueItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, ReviewDraft>>({});

  const loadQueue = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ items: ReviewQueueItem[] }>(
        '/api/assignments/review-queue'
      );
      setItems(res.items);
      const nextDrafts: Record<string, ReviewDraft> = {};
      for (const item of res.items) {
        nextDrafts[item.assignmentId] = {
          reviewNote: '',
          mode: item.memberSubsidyMode,
          memberYuan: centsToYuanString(item.memberSubsidyCents),
          memberNote: item.memberSubsidyNote,
        };
      }
      setDrafts(nextDrafts);
    } catch (err) {
      notify(err instanceof Error ? err.message : '加载待验收列表失败', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadQueue();
  }, [loadQueue]);

  const handleReviewDecision = async (
    item: ReviewQueueItem,
    action: 'approve' | 'reject'
  ) => {
    const draft = drafts[item.assignmentId];
    if (!draft) return;

    if (action === 'reject' && !draft.reviewNote.trim()) {
      notify('退回修改时请在验收评语中填写需要修改的具体意见', 'error');
      return;
    }

    let memberSubsidyCents: number;
    try {
      memberSubsidyCents = yuanInputToCents(
        draft.memberYuan || '0',
        draft.mode === 'addon'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : '个人补助金额格式无效', 'error');
      return;
    }

    setBusyId(item.assignmentId);
    try {
      await apiFetch(`/api/assignments/${item.assignmentId}/review`, {
        method: 'POST',
        body: JSON.stringify({
          action,
          reviewNote: draft.reviewNote.trim(),
          memberSubsidyMode: draft.mode,
          memberSubsidyCents,
          memberSubsidyNote: draft.memberNote.trim(),
        }),
      });
      notify(
        action === 'approve'
          ? `已验收通过【${item.displayName}】的任务成果，补助已转入待结算台账`
          : `已退回【${item.displayName}】补充修改`
      );
      await loadQueue();
    } catch (err) {
      notify(err instanceof Error ? err.message : '验收操作失败', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleClaimDecision = async (
    item: ReviewQueueItem,
    action: 'approve' | 'reject'
  ) => {
    setBusyId(item.assignmentId);
    try {
      await apiFetch(`/api/assignments/${item.assignmentId}/approve-claim`, {
        method: 'POST',
        body: JSON.stringify({
          action,
          note: drafts[item.assignmentId]?.reviewNote ?? '',
        }),
      });
      notify(action === 'approve' ? '已批准该成员认领任务' : '已拒绝该认领申请');
      await loadQueue();
    } catch (err) {
      notify(err instanceof Error ? err.message : '审批失败', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const submittedList = items.filter((i) => i.status === 'submitted');
  const pendingClaimList = items.filter((i) => i.status === 'pending_claim');

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">任务验收与认领审批台</h1>
        <p className="text-sm text-slate-500 mt-0.5">
          集中审核开启了“需要验收”开关的任务成果；验收通过时可顺手为优秀成员追加个人奖励补助
        </p>
      </div>

      {loading ? (
        <div className="py-16 text-center text-sm text-slate-500">正在加载待办审核项...</div>
      ) : items.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-14 text-center space-y-2">
          <ClipboardCheck className="w-10 h-10 text-emerald-500 mx-auto" />
          <div className="text-base font-bold text-slate-800">全部处理完毕！</div>
          <p className="text-xs text-slate-500">当前没有等待验收的成果或认领审批申请</p>
        </div>
      ) : (
        <div className="space-y-8">
          {/* Pending Claim Approvals */}
          {pendingClaimList.length > 0 && (
            <div className="space-y-3">
              <h2 className="text-base font-bold text-slate-900">
                待审批的任务认领申请 ({pendingClaimList.length})
              </h2>
              <div className="space-y-3">
                {pendingClaimList.map((item) => (
                  <div
                    key={item.assignmentId}
                    className="bg-white rounded-2xl border border-amber-200 p-5 flex flex-wrap items-center justify-between gap-4"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 text-xs font-semibold rounded-full bg-amber-100 text-amber-800">
                          申请认领
                        </span>
                        <span className="font-bold text-slate-900">{item.displayName}</span>
                        <span className="text-xs text-slate-400">@{item.username}</span>
                      </div>
                      <div className="text-sm text-slate-700 mt-1">
                        申请认领任务：<span className="font-semibold">{item.taskTitle}</span>（基础补助{' '}
                        {formatCurrency(item.baseSubsidyCents)}）
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={busyId === item.assignmentId}
                        onClick={() => void handleClaimDecision(item, 'reject')}
                        className="px-3.5 py-2 rounded-xl border border-rose-200 text-rose-700 text-xs font-semibold hover:bg-rose-50 cursor-pointer"
                      >
                        拒绝申请
                      </button>
                      <button
                        type="button"
                        disabled={busyId === item.assignmentId}
                        onClick={() => void handleClaimDecision(item, 'approve')}
                        className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 cursor-pointer"
                      >
                        批准认领
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Pending Deliverables Review */}
          {submittedList.length > 0 && (
            <div className="space-y-3">
              <h2 className="text-base font-bold text-slate-900">
                待验收的任务交付成果 ({submittedList.length})
              </h2>

              <div className="space-y-4">
                {submittedList.map((item) => {
                  const draft = drafts[item.assignmentId] ?? {
                    reviewNote: '',
                    mode: item.memberSubsidyMode,
                    memberYuan: centsToYuanString(item.memberSubsidyCents),
                    memberNote: item.memberSubsidyNote,
                  };

                  let previewEffective = item.effectiveSubsidyCents;
                  try {
                    const c = yuanInputToCents(
                      draft.memberYuan || '0',
                      draft.mode === 'addon'
                    );
                    previewEffective = computeEffectiveSubsidyCents(
                      item.baseSubsidyCents,
                      c,
                      draft.mode
                    );
                  } catch {
                    // ignore partial input
                  }

                  return (
                    <div
                      key={item.assignmentId}
                      className="bg-white rounded-2xl border border-slate-200 shadow-xs p-5 space-y-4"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="px-2.5 py-0.5 text-xs font-semibold rounded-full bg-purple-100 text-purple-800">
                              待验收
                            </span>
                            <span className="text-base font-bold text-slate-900">
                              {item.taskTitle}
                            </span>
                            <span className="text-xs px-2 py-0.5 rounded bg-slate-100 text-slate-600">
                              {item.taskCategory}
                            </span>
                          </div>
                          <div className="text-xs text-slate-500 mt-1">
                            提交成员：
                            <span className="font-semibold text-slate-800 ml-1">
                              {item.displayName} (@{item.username})
                            </span>{' '}
                            · 提交时间：{formatDateTime(item.updatedAt)}
                          </div>
                        </div>

                        <div className="text-right bg-indigo-50/80 border border-indigo-200/80 px-3.5 py-2 rounded-xl">
                          <div className="text-[11px] text-indigo-700">验收通过后应发补助</div>
                          <div className="text-lg font-extrabold text-indigo-700">
                            {formatCurrency(previewEffective)}
                          </div>
                        </div>
                      </div>

                      <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 text-sm text-slate-800 whitespace-pre-wrap">
                        <div className="text-xs font-semibold text-slate-400 mb-1">
                          成员提交的成果说明 / 链接：
                        </div>
                        {item.submissionNote || '（成员未填写文字说明）'}
                      </div>

                      {/* Subsidy & Review Feedback Form */}
                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-1">
                        <div className="p-3.5 rounded-xl bg-amber-50/50 border border-amber-200/80 space-y-2">
                          <div className="text-xs font-bold text-amber-900">
                            核定个人补助（基础补助 {formatCurrency(item.baseSubsidyCents)}）
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                            <select
                              value={draft.mode}
                              onChange={(e) =>
                                setDrafts((prev) => ({
                                  ...prev,
                                  [item.assignmentId]: {
                                    ...draft,
                                    mode: e.target.value as MemberSubsidyMode,
                                  },
                                }))
                              }
                              className="px-2.5 py-1.5 rounded-lg border border-amber-300 bg-white text-xs"
                            >
                              <option value="addon">基础之上叠加 (±)</option>
                              <option value="override">独立覆盖金额 (=)</option>
                            </select>

                            <input
                              type="text"
                              value={draft.memberYuan}
                              onChange={(e) =>
                                setDrafts((prev) => ({
                                  ...prev,
                                  [item.assignmentId]: {
                                    ...draft,
                                    memberYuan: e.target.value,
                                  },
                                }))
                              }
                              placeholder="个人补助(元)"
                              className="px-2.5 py-1.5 rounded-lg border border-amber-300 bg-white text-xs"
                            />

                            <input
                              type="text"
                              value={draft.memberNote}
                              onChange={(e) =>
                                setDrafts((prev) => ({
                                  ...prev,
                                  [item.assignmentId]: {
                                    ...draft,
                                    memberNote: e.target.value,
                                  },
                                }))
                              }
                              placeholder="个人补助说明"
                              className="px-2.5 py-1.5 rounded-lg border border-amber-300 bg-white text-xs"
                            />
                          </div>
                        </div>

                        <div className="space-y-2">
                          <input
                            type="text"
                            value={draft.reviewNote}
                            onChange={(e) =>
                              setDrafts((prev) => ({
                                ...prev,
                                [item.assignmentId]: {
                                  ...draft,
                                  reviewNote: e.target.value,
                                },
                              }))
                            }
                            placeholder="验收评语或退回修改意见（退回时必填）..."
                            className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                          />
                          <div className="flex items-center justify-end gap-2.5">
                            <button
                              type="button"
                              disabled={busyId === item.assignmentId}
                              onClick={() => void handleReviewDecision(item, 'reject')}
                              className="px-3.5 py-2 rounded-xl border border-rose-200 text-rose-700 text-xs font-semibold hover:bg-rose-50 inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>退回补充修改</span>
                            </button>
                            <button
                              type="button"
                              disabled={busyId === item.assignmentId}
                              onClick={() => void handleReviewDecision(item, 'approve')}
                              className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 inline-flex items-center gap-1.5 shadow-sm cursor-pointer"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>验收通过并核定补助</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
