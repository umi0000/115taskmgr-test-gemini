import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  Coins,
  Edit3,
  Send,
  ShieldCheck,
  UserPlus,
  Users,
  X,
  Zap,
} from 'lucide-react';
import {
  apiFetch,
  ASSIGNMENT_STATUS_META,
  formatDateOnly,
  formatDateTime,
  PRIORITY_META,
  TASK_STATUS_META,
} from '../lib/api';
import { useApp } from '../context/AppContext';
import {
  centsToYuanString,
  computeEffectiveSubsidyCents,
  formatCurrency,
  yuanInputToCents,
  type MemberSubsidyMode,
} from '@shared/subsidy';
import type { AssignmentView, TaskDetail } from '@shared/types';

interface DirectoryMember {
  id: string;
  username: string;
  displayName: string;
  email: string | null;
}

interface TaskDetailDrawerProps {
  taskId: string | null;
  onClose: () => void;
  onUpdated: () => void;
}

export function TaskDetailDrawer({
  taskId,
  onClose,
  onUpdated,
}: TaskDetailDrawerProps) {
  const { user, notify } = useApp();
  const [task, setTask] = useState<TaskDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);

  // Member submission state
  const [submissionNote, setSubmissionNote] = useState('');

  // Admin assign member panel
  const [showAssignPanel, setShowAssignPanel] = useState(false);
  const [directory, setDirectory] = useState<DirectoryMember[]>([]);
  const [assignUserId, setAssignUserId] = useState('');
  const [assignMode, setAssignMode] = useState<MemberSubsidyMode>('addon');
  const [assignSubsidyYuan, setAssignSubsidyYuan] = useState('0');
  const [assignSubsidyNote, setAssignSubsidyNote] = useState('');

  // Admin inline personal subsidy editor
  const [editingSubsidyId, setEditingSubsidyId] = useState<string | null>(null);
  const [editMode, setEditMode] = useState<MemberSubsidyMode>('addon');
  const [editYuan, setEditYuan] = useState('0');
  const [editNote, setEditNote] = useState('');

  const loadDetail = useCallback(async () => {
    if (!taskId) return;
    setLoading(true);
    try {
      const res = await apiFetch<{ task: TaskDetail }>(`/api/tasks/${taskId}`);
      setTask(res.task);
      if (res.task.myAssignment) {
        setSubmissionNote(res.task.myAssignment.submissionNote || '');
      } else {
        setSubmissionNote('');
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : '加载任务详情失败', 'error');
      onClose();
    } finally {
      setLoading(false);
    }
  }, [taskId, notify, onClose]);

  useEffect(() => {
    if (taskId) {
      setShowAssignPanel(false);
      setEditingSubsidyId(null);
      void loadDetail();
      if (user?.isAdmin) {
        void apiFetch<{ members: DirectoryMember[] }>('/api/users/directory')
          .then((r) => setDirectory(r.members))
          .catch(() => setDirectory([]));
      }
    } else {
      setTask(null);
    }
  }, [taskId, loadDetail, user?.isAdmin]);

  if (!taskId) return null;

  const handleSelfClaim = async () => {
    if (!task) return;
    setBusy(true);
    try {
      const res = await apiFetch<{ requireClaimApproval: boolean }>(
        `/api/tasks/${task.id}/claim`,
        { method: 'POST' }
      );
      notify(
        res.requireClaimApproval
          ? '认领申请已提交，请等待管理员审批'
          : '任务认领成功，已加入您的工作台！'
      );
      await loadDetail();
      onUpdated();
    } catch (err) {
      notify(err instanceof Error ? err.message : '认领失败', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleMemberSubmit = async () => {
    if (!task?.myAssignment) return;
    setBusy(true);
    try {
      const res = await apiFetch<{ autoCompleted: boolean }>(
        `/api/assignments/${task.myAssignment.id}/submit`,
        {
          method: 'POST',
          body: JSON.stringify({ submissionNote }),
        }
      );
      notify(
        res.autoCompleted
          ? '任务已完成（免验收模式），补助已自动计入待结算账单！'
          : '成果已提交，等待管理员验收'
      );
      await loadDetail();
      onUpdated();
    } catch (err) {
      notify(err instanceof Error ? err.message : '提交失败', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleCancelAssignment = async (assignmentId: string, isSelf: boolean) => {
    setBusy(true);
    try {
      await apiFetch(`/api/assignments/${assignmentId}/cancel`, { method: 'POST' });
      notify(isSelf ? '已放弃该任务' : '已移除该成员指派', 'info');
      await loadDetail();
      onUpdated();
    } catch (err) {
      notify(err instanceof Error ? err.message : '操作失败', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleAdminAssign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!task || !assignUserId) return;
    let cents: number;
    try {
      cents = yuanInputToCents(assignSubsidyYuan || '0', assignMode === 'addon');
    } catch (err) {
      notify(err instanceof Error ? err.message : '金额格式错误', 'error');
      return;
    }

    setBusy(true);
    try {
      await apiFetch(`/api/tasks/${task.id}/assign`, {
        method: 'POST',
        body: JSON.stringify({
          assignments: [
            {
              userId: assignUserId,
              memberSubsidyMode: assignMode,
              memberSubsidyCents: cents,
              memberSubsidyNote: assignSubsidyNote.trim(),
            },
          ],
        }),
      });
      notify('已成功指派成员并配置个人补助');
      setShowAssignPanel(false);
      setAssignUserId('');
      setAssignSubsidyYuan('0');
      setAssignSubsidyNote('');
      await loadDetail();
      onUpdated();
    } catch (err) {
      notify(err instanceof Error ? err.message : '指派失败', 'error');
    } finally {
      setBusy(false);
    }
  };

  const startEditPersonalSubsidy = (a: AssignmentView) => {
    setEditingSubsidyId(a.id);
    setEditMode(a.memberSubsidyMode ?? 'addon');
    setEditYuan(centsToYuanString(a.memberSubsidyCents ?? 0));
    setEditNote(a.memberSubsidyNote ?? '');
  };

  const handleSavePersonalSubsidy = async (assignmentId: string) => {
    let cents: number;
    try {
      cents = yuanInputToCents(editYuan || '0', editMode === 'addon');
    } catch (err) {
      notify(err instanceof Error ? err.message : '金额格式无效', 'error');
      return;
    }

    setBusy(true);
    try {
      await apiFetch(`/api/assignments/${assignmentId}/subsidy`, {
        method: 'PATCH',
        body: JSON.stringify({
          memberSubsidyMode: editMode,
          memberSubsidyCents: cents,
          memberSubsidyNote: editNote.trim(),
        }),
      });
      notify('成员个人补助已更新');
      setEditingSubsidyId(null);
      await loadDetail();
      onUpdated();
    } catch (err) {
      notify(err instanceof Error ? err.message : '更新补助失败', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleQuickReview = async (
    assignmentId: string,
    action: 'approve' | 'reject'
  ) => {
    const note =
      action === 'reject'
        ? window.prompt('请输入退回修改意见（方便成员补充完善）：', '') ?? ''
        : '';
    if (action === 'reject' && !note.trim()) {
      notify('退回修改时请填写简要修改建议', 'info');
      return;
    }
    setBusy(true);
    try {
      await apiFetch(`/api/assignments/${assignmentId}/review`, {
        method: 'POST',
        body: JSON.stringify({ action, reviewNote: note }),
      });
      notify(action === 'approve' ? '验收通过，补助已计入待结算台账' : '已退回成员修改');
      await loadDetail();
      onUpdated();
    } catch (err) {
      notify(err instanceof Error ? err.message : '验收操作失败', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleQuickClaimApproval = async (
    assignmentId: string,
    action: 'approve' | 'reject'
  ) => {
    setBusy(true);
    try {
      await apiFetch(`/api/assignments/${assignmentId}/approve-claim`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      notify(action === 'approve' ? '已批准该成员认领' : '已拒绝该认领申请');
      await loadDetail();
      onUpdated();
    } catch (err) {
      notify(err instanceof Error ? err.message : '审批失败', 'error');
    } finally {
      setBusy(false);
    }
  };

  const unassignedMembers = directory.filter(
    (m) => !task?.assignments.some((a) => a.userId === m.id)
  );

  const canClaim =
    task &&
    task.allowSelfClaim &&
    (task.status === 'open' || task.status === 'in_progress') &&
    (task.maxAssignees === null || task.activeAssigneeCount < task.maxAssignees) &&
    !task.myAssignment;

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-slate-900/40 backdrop-blur-xs">
      <div className="w-full max-w-2xl bg-white h-full shadow-2xl flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/70">
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold text-slate-500">任务详情与成员补助</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {loading || !task ? (
          <div className="flex-1 flex items-center justify-center text-sm text-slate-500">
            正在加载任务详情...
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto p-6 space-y-6">
            {/* Title & Badges */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`px-2.5 py-0.5 text-xs font-semibold rounded-full ${
                    TASK_STATUS_META[task.status].badge
                  }`}
                >
                  {TASK_STATUS_META[task.status].label}
                </span>
                <span
                  className={`px-2.5 py-0.5 text-xs font-medium rounded-full border ${
                    PRIORITY_META[task.priority].badge
                  }`}
                >
                  {PRIORITY_META[task.priority].label}
                </span>
                <span className="px-2.5 py-0.5 text-xs font-medium rounded-full bg-slate-100 text-slate-700">
                  {task.category}
                </span>
                {task.requireReview ? (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 text-xs font-medium rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    需管理员验收
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 text-xs font-medium rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                    <Zap className="w-3.5 h-3.5" />
                    免验收直通
                  </span>
                )}
              </div>

              <h2 className="text-xl font-bold text-slate-900">{task.title}</h2>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 pt-1">
                <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200/80">
                  <div className="text-xs text-amber-800 flex items-center gap-1">
                    <Coins className="w-3.5 h-3.5" />
                    <span>任务基础补助</span>
                  </div>
                  <div className="text-lg font-bold text-amber-900 mt-0.5">
                    {formatCurrency(task.baseSubsidyCents)}
                    <span className="text-xs font-normal text-amber-700 ml-1">/人</span>
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-xs text-slate-500 flex items-center gap-1">
                    <Users className="w-3.5 h-3.5" />
                    <span>参与名额</span>
                  </div>
                  <div className="text-base font-bold text-slate-900 mt-1">
                    {task.activeAssigneeCount} /{' '}
                    {task.maxAssignees === null ? '不限' : task.maxAssignees}
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 col-span-2 sm:col-span-1">
                  <div className="text-xs text-slate-500 flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5" />
                    <span>截止日期</span>
                  </div>
                  <div className="text-sm font-semibold text-slate-800 mt-1.5">
                    {formatDateOnly(task.dueDate)}
                  </div>
                </div>
              </div>
            </div>

            {/* Description */}
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200/80">
              <div className="text-xs font-semibold text-slate-500 mb-1.5">任务需求说明</div>
              <div className="text-sm text-slate-800 whitespace-pre-wrap leading-relaxed">
                {task.description || '暂无详细说明'}
              </div>
            </div>

            {/* Current User Action Box */}
            {canClaim && (
              <div className="p-4 rounded-2xl bg-indigo-50 border border-indigo-200 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-bold text-indigo-950">
                    该任务正在开放认领中
                  </div>
                  <p className="text-xs text-indigo-700 mt-0.5">
                    基础补助 {formatCurrency(task.baseSubsidyCents)}
                    {task.requireClaimApproval ? ' · 认领后需管理员审批' : ' · 点击即可开始执行'}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleSelfClaim}
                  className="px-5 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 shadow-sm disabled:opacity-50 cursor-pointer"
                >
                  立即认领任务
                </button>
              </div>
            )}

            {task.myAssignment && (
              <div className="p-4 rounded-2xl border-2 border-indigo-200 bg-indigo-50/40 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold text-slate-900">我的执行进度</span>
                    <span
                      className={`px-2.5 py-0.5 text-xs font-semibold rounded-full border ${
                        ASSIGNMENT_STATUS_META[task.myAssignment.status].badge
                      }`}
                    >
                      {ASSIGNMENT_STATUS_META[task.myAssignment.status].label}
                    </span>
                  </div>

                  {task.myAssignment.effectiveSubsidyCents !== null && (
                    <div className="text-xs font-semibold text-indigo-900 bg-white px-3 py-1 rounded-lg border border-indigo-200">
                      我的核定补助:{' '}
                      <span className="text-indigo-600 text-sm">
                        {formatCurrency(task.myAssignment.effectiveSubsidyCents)}
                      </span>
                      {task.myAssignment.memberSubsidyMode === 'override' ? (
                        <span className="text-slate-500 font-normal ml-1">(独立定价)</span>
                      ) : (task.myAssignment.memberSubsidyCents ?? 0) !== 0 ? (
                        <span className="text-slate-500 font-normal ml-1">
                          (基础 {formatCurrency(task.baseSubsidyCents)}{' '}
                          {(task.myAssignment.memberSubsidyCents ?? 0) > 0 ? '+' : ''}{' '}
                          个人 {formatCurrency(task.myAssignment.memberSubsidyCents ?? 0)})
                        </span>
                      ) : null}
                    </div>
                  )}
                </div>

                {task.myAssignment.reviewNote && (
                  <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-900 flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                    <div>
                      <span className="font-semibold">管理员反馈意见：</span>
                      {task.myAssignment.reviewNote}
                    </div>
                  </div>
                )}

                {(task.myAssignment.status === 'in_progress' ||
                  task.myAssignment.status === 'revision_needed') && (
                  <div className="space-y-2.5 pt-1">
                    <textarea
                      rows={3}
                      value={submissionNote}
                      onChange={(e) => setSubmissionNote(e.target.value)}
                      placeholder="填写交付成果说明、文件/仓库链接或完成备注..."
                      className="w-full px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void handleCancelAssignment(task.myAssignment!.id, true)
                        }
                        className="px-3 py-1.5 rounded-lg text-xs font-medium text-rose-600 hover:bg-rose-50 cursor-pointer"
                      >
                        放弃此任务
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={handleMemberSubmit}
                        className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 flex items-center gap-1.5 shadow-sm cursor-pointer"
                      >
                        <Send className="w-4 h-4" />
                        <span>
                          {task.requireReview
                            ? '提交成果待验收'
                            : '完成任务 (免验收直通)'}
                        </span>
                      </button>
                    </div>
                  </div>
                )}

                {task.myAssignment.status === 'completed' && (
                  <div className="flex items-center gap-2 text-xs text-emerald-700 font-medium">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>
                      已完成于 {formatDateTime(task.myAssignment.completedAt)} · 结算状态：
                      {task.myAssignment.settlementStatus === 'settled'
                        ? '已发放结算'
                        : '待财务结算'}
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* Participants & Admin Per-Member Subsidy Controls */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900">
                  参与成员与个人补助明细 ({task.assignments.length})
                </h3>
                {user?.isAdmin && task.status !== 'archived' && (
                  <button
                    type="button"
                    onClick={() => setShowAssignPanel((v) => !v)}
                    className="px-3 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 flex items-center gap-1.5 cursor-pointer"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>指派成员 / 设补助</span>
                  </button>
                )}
              </div>

              {user?.isAdmin && showAssignPanel && (
                <form
                  onSubmit={handleAdminAssign}
                  className="p-4 rounded-xl bg-slate-50 border border-slate-300 space-y-3"
                >
                  <div className="text-xs font-bold text-slate-800">
                    管理员直接指派成员并核定个人补助
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <select
                      required
                      value={assignUserId}
                      onChange={(e) => setAssignUserId(e.target.value)}
                      className="px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white"
                    >
                      <option value="">选择成员...</option>
                      {unassignedMembers.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.displayName} (@{m.username})
                        </option>
                      ))}
                    </select>

                    <select
                      value={assignMode}
                      onChange={(e) => setAssignMode(e.target.value as MemberSubsidyMode)}
                      className="px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white"
                    >
                      <option value="addon">在任务基础补助上叠加 (±)</option>
                      <option value="override">独立覆盖核定金额 (=)</option>
                    </select>

                    <input
                      type="text"
                      value={assignSubsidyYuan}
                      onChange={(e) => setAssignSubsidyYuan(e.target.value)}
                      placeholder="个人补助金额 (元，如 50.00)"
                      className="px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white"
                    />

                    <input
                      type="text"
                      value={assignSubsidyNote}
                      onChange={(e) => setAssignSubsidyNote(e.target.value)}
                      placeholder="个人补助说明 (如：核心骨干补贴)"
                      className="px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white"
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowAssignPanel(false)}
                      className="px-3 py-1.5 rounded-lg text-xs text-slate-600 hover:bg-slate-200/60 cursor-pointer"
                    >
                      收起
                    </button>
                    <button
                      type="submit"
                      disabled={busy || !assignUserId}
                      className="px-4 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 disabled:opacity-40 cursor-pointer"
                    >
                      确认指派
                    </button>
                  </div>
                </form>
              )}

              {task.assignments.length === 0 ? (
                <div className="p-6 text-center rounded-xl border border-dashed border-slate-200 text-sm text-slate-400">
                  暂未有成员认领或被指派该任务
                </div>
              ) : (
                <div className="space-y-2.5">
                  {task.assignments.map((a) => {
                    const isEditingThis = editingSubsidyId === a.id;
                    let previewEffective = a.effectiveSubsidyCents ?? 0;
                    if (isEditingThis) {
                      try {
                        const c = yuanInputToCents(editYuan || '0', editMode === 'addon');
                        previewEffective = computeEffectiveSubsidyCents(
                          task.baseSubsidyCents,
                          c,
                          editMode
                        );
                      } catch {
                        // ignore invalid typing preview
                      }
                    }

                    return (
                      <div
                        key={a.id}
                        className="p-4 rounded-xl border border-slate-200 bg-white space-y-2.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-bold text-slate-900">
                              {a.displayName}
                            </span>
                            <span className="text-xs text-slate-400">@{a.username}</span>
                            <span className="text-[11px] px-2 py-0.5 rounded bg-slate-100 text-slate-600">
                              {a.assignType === 'admin_assign' ? '管理员指派' : '自主认领'}
                            </span>
                            <span
                              className={`px-2 py-0.5 text-xs font-medium rounded-full border ${
                                ASSIGNMENT_STATUS_META[a.status].badge
                              }`}
                            >
                              {ASSIGNMENT_STATUS_META[a.status].label}
                            </span>
                          </div>

                          {a.effectiveSubsidyCents !== null && (
                            <div className="text-right">
                              <span className="text-sm font-bold text-slate-900">
                                {formatCurrency(a.effectiveSubsidyCents)}
                              </span>
                              {a.memberSubsidyMode === 'override' ? (
                                <span className="block text-[11px] text-indigo-600">
                                  独立核定个人补助
                                </span>
                              ) : (a.memberSubsidyCents ?? 0) !== 0 ? (
                                <span className="block text-[11px] text-indigo-600">
                                  基础 {formatCurrency(task.baseSubsidyCents)}{' '}
                                  {(a.memberSubsidyCents ?? 0) > 0 ? '+' : ''}{' '}
                                  个人 {formatCurrency(a.memberSubsidyCents ?? 0)}
                                </span>
                              ) : (
                                <span className="block text-[11px] text-slate-400">
                                  标准任务基础补助
                                </span>
                              )}
                            </div>
                          )}
                        </div>

                        {a.memberSubsidyNote && (
                          <div className="text-xs text-indigo-700 bg-indigo-50/70 px-2.5 py-1 rounded-lg">
                            个人补助说明：{a.memberSubsidyNote}
                          </div>
                        )}

                        {a.submissionNote && (
                          <div className="text-xs text-slate-700 bg-slate-50 p-2.5 rounded-lg border border-slate-200/70 whitespace-pre-wrap">
                            <span className="font-semibold text-slate-500">提交说明：</span>
                            {a.submissionNote}
                          </div>
                        )}

                        {/* Admin Inline Per-Member Subsidy Editor */}
                        {user?.isAdmin && isEditingThis && (
                          <div className="p-3 rounded-xl bg-amber-50/60 border border-amber-200 space-y-2.5">
                            <div className="flex items-center justify-between text-xs font-semibold text-amber-900">
                              <span>单独设置【{a.displayName}】的成员个人补助</span>
                              <span>重算后实得: {formatCurrency(previewEffective)}</span>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                              <select
                                value={editMode}
                                onChange={(e) =>
                                  setEditMode(e.target.value as MemberSubsidyMode)
                                }
                                className="px-2.5 py-1.5 rounded-lg border border-amber-300 bg-white text-xs"
                              >
                                <option value="addon">叠加在任务补助上 (±)</option>
                                <option value="override">独立覆盖金额 (=)</option>
                              </select>
                              <input
                                type="text"
                                value={editYuan}
                                onChange={(e) => setEditYuan(e.target.value)}
                                placeholder="金额 (元)"
                                className="px-2.5 py-1.5 rounded-lg border border-amber-300 bg-white text-xs"
                              />
                              <input
                                type="text"
                                value={editNote}
                                onChange={(e) => setEditNote(e.target.value)}
                                placeholder="原因备注"
                                className="px-2.5 py-1.5 rounded-lg border border-amber-300 bg-white text-xs"
                              />
                            </div>
                            <div className="flex justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setEditingSubsidyId(null)}
                                className="px-2.5 py-1 text-xs text-slate-600 cursor-pointer"
                              >
                                取消
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleSavePersonalSubsidy(a.id)}
                                className="px-3 py-1 rounded-lg bg-amber-600 text-white text-xs font-semibold hover:bg-amber-700 cursor-pointer"
                              >
                                保存个人补助
                              </button>
                            </div>
                          </div>
                        )}

                        {/* Admin Action Bar for each participant */}
                        {user?.isAdmin && (
                          <div className="pt-1 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100">
                            <span className="text-[11px] text-slate-400">
                              加入于 {formatDateTime(a.claimedAt)}
                              {a.settlementStatus === 'settled' && ' · 已结算发放'}
                            </span>

                            <div className="flex flex-wrap items-center gap-2">
                              {a.status === 'pending_claim' && (
                                <>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() =>
                                      void handleQuickClaimApproval(a.id, 'approve')
                                    }
                                    className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700 cursor-pointer"
                                  >
                                    批准认领
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() =>
                                      void handleQuickClaimApproval(a.id, 'reject')
                                    }
                                    className="px-2.5 py-1 rounded-lg bg-rose-50 text-rose-700 text-xs font-medium hover:bg-rose-100 cursor-pointer"
                                  >
                                    拒绝
                                  </button>
                                </>
                              )}

                              {a.status === 'submitted' && (
                                <>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void handleQuickReview(a.id, 'approve')}
                                    className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700 cursor-pointer"
                                  >
                                    验收通过
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void handleQuickReview(a.id, 'reject')}
                                    className="px-2.5 py-1 rounded-lg bg-rose-50 text-rose-700 text-xs font-medium hover:bg-rose-100 cursor-pointer"
                                  >
                                    退回修改
                                  </button>
                                </>
                              )}

                              {a.settlementStatus !== 'settled' && !isEditingThis && (
                                <button
                                  type="button"
                                  onClick={() => startEditPersonalSubsidy(a)}
                                  className="px-2.5 py-1 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-1 cursor-pointer"
                                >
                                  <Edit3 className="w-3 h-3" />
                                  <span>个人补助</span>
                                </button>
                              )}

                              {a.settlementStatus !== 'settled' && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleCancelAssignment(a.id, false)}
                                  className="px-2 py-1 rounded-lg text-xs text-rose-600 hover:bg-rose-50 cursor-pointer"
                                >
                                  移除
                                </button>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
