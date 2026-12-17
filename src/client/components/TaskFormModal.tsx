import React, { useEffect, useState } from 'react';
import { Plus, ShieldCheck, Trash2, X, Zap } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useApp } from '../context/AppContext';
import {
  centsToYuanString,
  computeEffectiveSubsidyCents,
  formatCurrency,
  yuanInputToCents,
  type MemberSubsidyMode,
} from '@shared/subsidy';
import type { TaskPriority, TaskStatus, TaskSummary } from '@shared/types';

interface DirectoryMember {
  id: string;
  username: string;
  displayName: string;
  email: string | null;
}

interface InitialAssignDraft {
  userId: string;
  memberSubsidyMode: MemberSubsidyMode;
  memberSubsidyYuan: string;
  memberSubsidyNote: string;
}

interface TaskFormModalProps {
  open: boolean;
  editingTask: TaskSummary | null;
  onClose: () => void;
  onSaved: () => void;
}

const CATEGORY_SUGGESTIONS = ['常规', '设计视觉', '前端开发', '后端研发', '视频剪辑', '活动运营'];

export function TaskFormModal({
  open,
  editingTask,
  onClose,
  onSaved,
}: TaskFormModalProps) {
  const { settings, notify } = useApp();
  const [submitting, setSubmitting] = useState(false);
  const [members, setMembers] = useState<DirectoryMember[]>([]);

  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('常规');
  const [priority, setPriority] = useState<TaskPriority>('medium');
  const [status, setStatus] = useState<TaskStatus>('open');
  const [description, setDescription] = useState('');
  const [baseSubsidyYuan, setBaseSubsidyYuan] = useState('0');
  const [allowSelfClaim, setAllowSelfClaim] = useState(true);
  const [hasQuotaLimit, setHasQuotaLimit] = useState(false);
  const [maxAssigneesInput, setMaxAssigneesInput] = useState('3');
  const [requireReview, setRequireReview] = useState(true);
  const [requireClaimApproval, setRequireClaimApproval] = useState(false);
  const [dueDateStr, setDueDateStr] = useState('');

  const [initialAssigns, setInitialAssigns] = useState<InitialAssignDraft[]>([]);
  const [selectedMemberToAdd, setSelectedMemberToAdd] = useState('');

  useEffect(() => {
    if (!open) return;

    void apiFetch<{ members: DirectoryMember[] }>('/api/users/directory')
      .then((res) => setMembers(res.members))
      .catch(() => setMembers([]));

    if (editingTask) {
      setTitle(editingTask.title);
      setCategory(editingTask.category);
      setPriority(editingTask.priority);
      setStatus(editingTask.status);
      setDescription(editingTask.description);
      setBaseSubsidyYuan(centsToYuanString(editingTask.baseSubsidyCents));
      setAllowSelfClaim(editingTask.allowSelfClaim);
      setHasQuotaLimit(editingTask.maxAssignees !== null);
      setMaxAssigneesInput(String(editingTask.maxAssignees ?? 3));
      setRequireReview(editingTask.requireReview);
      setRequireClaimApproval(editingTask.requireClaimApproval);
      setDueDateStr(
        editingTask.dueDate
          ? new Date(editingTask.dueDate).toISOString().slice(0, 10)
          : ''
      );
      setInitialAssigns([]);
    } else {
      setTitle('');
      setCategory('常规');
      setPriority('medium');
      setStatus('open');
      setDescription('');
      setBaseSubsidyYuan('100.00');
      setAllowSelfClaim(true);
      setHasQuotaLimit(false);
      setMaxAssigneesInput('3');
      setRequireReview(settings.default_require_review);
      setRequireClaimApproval(settings.default_require_claim_approval);
      setDueDateStr('');
      setInitialAssigns([]);
    }
  }, [open, editingTask, settings]);

  if (!open) return null;

  let previewBaseCents = 0;
  try {
    previewBaseCents = yuanInputToCents(baseSubsidyYuan, false);
  } catch {
    previewBaseCents = 0;
  }

  const handleAddInitialMember = () => {
    if (!selectedMemberToAdd) return;
    if (initialAssigns.some((a) => a.userId === selectedMemberToAdd)) return;
    setInitialAssigns((prev) => [
      ...prev,
      {
        userId: selectedMemberToAdd,
        memberSubsidyMode: 'addon',
        memberSubsidyYuan: '0',
        memberSubsidyNote: '',
      },
    ]);
    setSelectedMemberToAdd('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    let baseSubsidyCents: number;
    try {
      baseSubsidyCents = yuanInputToCents(baseSubsidyYuan, false);
    } catch (err) {
      notify(err instanceof Error ? err.message : '任务基础补助金额格式有误', 'error');
      return;
    }

    const maxAssignees = hasQuotaLimit ? Math.max(1, Number(maxAssigneesInput) || 1) : null;
    const dueDate = dueDateStr ? new Date(`${dueDateStr}T23:59:59`).getTime() : null;

    let parsedInitialAssignments;
    if (!editingTask && initialAssigns.length > 0) {
      try {
        parsedInitialAssignments = initialAssigns.map((a) => ({
          userId: a.userId,
          memberSubsidyMode: a.memberSubsidyMode,
          memberSubsidyCents: yuanInputToCents(
            a.memberSubsidyYuan || '0',
            a.memberSubsidyMode === 'addon'
          ),
          memberSubsidyNote: a.memberSubsidyNote.trim(),
        }));
      } catch (err) {
        notify(err instanceof Error ? err.message : '成员个人补助金额格式有误', 'error');
        return;
      }
    }

    setSubmitting(true);
    try {
      if (editingTask) {
        await apiFetch(`/api/tasks/${editingTask.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            title,
            category,
            priority,
            status,
            description,
            baseSubsidyCents,
            allowSelfClaim,
            maxAssignees,
            requireReview,
            requireClaimApproval,
            dueDate,
          }),
        });
        notify('任务信息与流程开关已更新');
      } else {
        await apiFetch('/api/tasks', {
          method: 'POST',
          body: JSON.stringify({
            title,
            category,
            priority,
            status,
            description,
            baseSubsidyCents,
            allowSelfClaim,
            maxAssignees,
            requireReview,
            requireClaimApproval,
            dueDate,
            initialAssignments: parsedInitialAssignments,
          }),
        });
        notify('新任务已成功发布');
      }
      onSaved();
      onClose();
    } catch (err) {
      notify(err instanceof Error ? err.message : '保存任务失败', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const availableMembersToPick = members.filter(
    (m) => !initialAssigns.some((a) => a.userId === m.id)
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs overflow-y-auto">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-2xl max-h-[92vh] flex flex-col">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              {editingTask ? '编辑任务与流程设置' : '发布新工作室任务'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              可设置任务基础补助、自主认领规则、是否需要验收，并可针对成员单独设置补助
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 overflow-y-auto space-y-5 flex-1">
          <div className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                任务标题 <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="例如：工作室春季招新海报视觉设计"
                className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">分类</label>
                <input
                  type="text"
                  list="task-categories"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
                <datalist id="task-categories">
                  {CATEGORY_SUGGESTIONS.map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">优先级</label>
                <select
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as TaskPriority)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                >
                  <option value="low">低优先级</option>
                  <option value="medium">普通</option>
                  <option value="high">高优先级</option>
                  <option value="urgent">紧急</option>
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">任务状态</label>
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as TaskStatus)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                >
                  <option value="open">开放认领</option>
                  <option value="in_progress">进行中</option>
                  <option value="draft">草稿 (仅管理员可见)</option>
                  <option value="completed">已结项</option>
                  <option value="archived">已归档</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                任务需求与交付说明
              </label>
              <textarea
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="填写任务目标、交付物要求、参考资料链接等..."
                className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  任务基础补助 (元/人)
                </label>
                <div className="relative">
                  <span className="absolute left-3.5 top-2 text-slate-400 text-sm">¥</span>
                  <input
                    type="text"
                    value={baseSubsidyYuan}
                    onChange={(e) => setBaseSubsidyYuan(e.target.value)}
                    placeholder="0.00"
                    className="w-full pl-8 pr-3.5 py-2 rounded-xl border border-slate-300 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
                <p className="text-[11px] text-slate-500 mt-1">
                  每位完成成员默认享有的基础任务补助，还可为单个成员额外追加或覆盖
                </p>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  截止日期 (可选)
                </label>
                <input
                  type="date"
                  value={dueDateStr}
                  onChange={(e) => setDueDateStr(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
            </div>
          </div>

          {/* 认领与名额规则 */}
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
            <div className="text-xs font-semibold text-slate-700 uppercase tracking-wider">
              认领规则与流程开关
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="flex items-center gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowSelfClaim}
                  onChange={(e) => setAllowSelfClaim(e.target.checked)}
                  className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500"
                />
                <span className="text-sm text-slate-800 font-medium">
                  允许成员在大厅自主认领
                </span>
              </label>

              <div className="flex items-center gap-2">
                <label className="flex items-center gap-2 cursor-pointer text-sm text-slate-700">
                  <input
                    type="checkbox"
                    checked={hasQuotaLimit}
                    onChange={(e) => setHasQuotaLimit(e.target.checked)}
                    className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500"
                  />
                  <span>限制参与人数上限</span>
                </label>
                {hasQuotaLimit && (
                  <input
                    type="number"
                    min={1}
                    max={500}
                    value={maxAssigneesInput}
                    onChange={(e) => setMaxAssigneesInput(e.target.value)}
                    className="w-20 px-2.5 py-1 rounded-lg border border-slate-300 text-sm bg-white"
                  />
                )}
              </div>
            </div>

            {/* 核心需求：验收开关 */}
            <div className="pt-2 border-t border-slate-200/80 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label
                className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition-colors ${
                  requireReview
                    ? 'bg-indigo-50/70 border-indigo-200'
                    : 'bg-emerald-50/60 border-emerald-200'
                }`}
              >
                <input
                  type="checkbox"
                  checked={requireReview}
                  onChange={(e) => setRequireReview(e.target.checked)}
                  className="mt-1 w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500"
                />
                <div>
                  <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                    {requireReview ? (
                      <>
                        <ShieldCheck className="w-4 h-4 text-indigo-600" />
                        <span>需要管理员验收</span>
                      </>
                    ) : (
                      <>
                        <Zap className="w-4 h-4 text-emerald-600" />
                        <span>免验收（提交即完成）</span>
                      </>
                    )}
                  </div>
                  <p className="text-xs text-slate-600 mt-0.5">
                    {requireReview
                      ? '成员提交后进入“待验收”，管理员通过后计入待结算补助'
                      : '关闭验收：成员点击提交即自动变为“已完成”并计入待结算补助'}
                  </p>
                </div>
              </label>

              <label className="flex items-start gap-3 p-3 rounded-xl border border-slate-200 bg-white cursor-pointer">
                <input
                  type="checkbox"
                  checked={requireClaimApproval}
                  onChange={(e) => setRequireClaimApproval(e.target.checked)}
                  disabled={!allowSelfClaim}
                  className="mt-1 w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500 disabled:opacity-40"
                />
                <div className={!allowSelfClaim ? 'opacity-50' : ''}>
                  <div className="text-sm font-semibold text-slate-900">
                    认领需管理员先审批
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5">
                    开启后成员认领需审批通过才开始；关闭则点击即刻认领成功
                  </p>
                </div>
              </label>
            </div>
          </div>

          {/* 新建任务时同步指派成员与个人补助 */}
          {!editingTask && (
            <div className="p-4 rounded-xl border border-slate-200 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-semibold text-slate-900">
                    直接指派成员 & 配置个人专属补助 (可选)
                  </div>
                  <p className="text-xs text-slate-500">
                    发布后也可随时在任务详情中增删指派成员或单独调整个人补助
                  </p>
                </div>
              </div>

              <div className="flex gap-2">
                <select
                  value={selectedMemberToAdd}
                  onChange={(e) => setSelectedMemberToAdd(e.target.value)}
                  className="flex-1 px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
                >
                  <option value="">选择要直接指派的工作室成员...</option>
                  {availableMembersToPick.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.displayName} (@{m.username})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={handleAddInitialMember}
                  disabled={!selectedMemberToAdd}
                  className="px-3.5 py-2 rounded-xl bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 disabled:opacity-40 flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>添加指派</span>
                </button>
              </div>

              {initialAssigns.length > 0 && (
                <div className="space-y-2.5 pt-1">
                  {initialAssigns.map((item, idx) => {
                    const memberInfo = members.find((m) => m.id === item.userId);
                    let memberCents = 0;
                    try {
                      memberCents = yuanInputToCents(
                        item.memberSubsidyYuan || '0',
                        item.memberSubsidyMode === 'addon'
                      );
                    } catch {
                      memberCents = 0;
                    }
                    const effective = computeEffectiveSubsidyCents(
                      previewBaseCents,
                      memberCents,
                      item.memberSubsidyMode
                    );

                    return (
                      <div
                        key={item.userId}
                        className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2"
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-sm font-semibold text-slate-900">
                            {memberInfo?.displayName ?? item.userId}
                          </span>
                          <div className="flex items-center gap-3">
                            <span className="text-xs font-semibold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded-md">
                              预计实得: {formatCurrency(effective)}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setInitialAssigns((prev) =>
                                  prev.filter((_, i) => i !== idx)
                                )
                              }
                              className="text-slate-400 hover:text-rose-600 cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          <select
                            value={item.memberSubsidyMode}
                            onChange={(e) => {
                              const mode = e.target.value as MemberSubsidyMode;
                              setInitialAssigns((prev) =>
                                prev.map((row, i) =>
                                  i === idx ? { ...row, memberSubsidyMode: mode } : row
                                )
                              );
                            }}
                            className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white"
                          >
                            <option value="addon">在任务补助上叠加 (±)</option>
                            <option value="override">独立覆盖核定金额 (=)</option>
                          </select>

                          <input
                            type="text"
                            value={item.memberSubsidyYuan}
                            onChange={(e) => {
                              const val = e.target.value;
                              setInitialAssigns((prev) =>
                                prev.map((row, i) =>
                                  i === idx ? { ...row, memberSubsidyYuan: val } : row
                                )
                              );
                            }}
                            placeholder="个人补助(元)"
                            className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white"
                          />

                          <input
                            type="text"
                            value={item.memberSubsidyNote}
                            onChange={(e) => {
                              const val = e.target.value;
                              setInitialAssigns((prev) =>
                                prev.map((row, i) =>
                                  i === idx ? { ...row, memberSubsidyNote: val } : row
                                )
                              );
                            }}
                            placeholder="补助备注 (如: 主创额外补贴)"
                            className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white"
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          <div className="pt-2 flex items-center justify-end gap-3 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-slate-300 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 disabled:opacity-50 shadow-sm cursor-pointer"
            >
              {submitting ? '保存中...' : editingTask ? '保存修改' : '立即发布任务'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
