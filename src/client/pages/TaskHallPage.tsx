import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  Coins,
  Megaphone,
  Plus,
  Search,
  ShieldCheck,
  Users,
  Zap,
} from 'lucide-react';
import {
  apiFetch,
  ASSIGNMENT_STATUS_META,
  formatDateOnly,
  PRIORITY_META,
  TASK_STATUS_META,
} from '../lib/api';
import { useApp } from '../context/AppContext';
import { formatCurrency } from '@shared/subsidy';
import { TaskDetailDrawer } from '../components/TaskDetailDrawer';
import { TaskFormModal } from '../components/TaskFormModal';
import type { TaskSummary } from '@shared/types';

export function TaskHallPage() {
  const { user, settings, notify } = useApp();
  const [tasks, setTasks] = useState<TaskSummary[]>([]);
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [claimableOnly, setClaimableOnly] = useState(false);

  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [claimingId, setClaimingId] = useState<string | null>(null);

  const loadTasks = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ tasks: TaskSummary[] }>('/api/tasks');
      setTasks(res.tasks);
    } catch (err) {
      notify(err instanceof Error ? err.message : '获取任务列表失败', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadTasks();
  }, [loadTasks]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    tasks.forEach((t) => set.add(t.category));
    return ['all', ...Array.from(set)];
  }, [tasks]);

  const filteredTasks = useMemo(() => {
    return tasks.filter((t) => {
      if (t.status === 'draft' || t.status === 'archived') return false;
      if (categoryFilter !== 'all' && t.category !== categoryFilter) return false;
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        if (
          !t.title.toLowerCase().includes(q) &&
          !t.description.toLowerCase().includes(q) &&
          !t.category.toLowerCase().includes(q)
        ) {
          return false;
        }
      }
      if (claimableOnly) {
        const hasQuota =
          t.maxAssignees === null || t.activeAssigneeCount < t.maxAssignees;
        const statusOk = t.status === 'open' || t.status === 'in_progress';
        if (!t.allowSelfClaim || !hasQuota || !statusOk || t.myAssignment) {
          return false;
        }
      }
      return true;
    });
  }, [tasks, categoryFilter, search, claimableOnly]);

  const handleQuickClaim = async (e: React.MouseEvent, task: TaskSummary) => {
    e.stopPropagation();
    setClaimingId(task.id);
    try {
      const res = await apiFetch<{ requireClaimApproval: boolean }>(
        `/api/tasks/${task.id}/claim`,
        { method: 'POST' }
      );
      notify(
        res.requireClaimApproval
          ? '认领申请已提交，等待管理员审批'
          : `已成功认领「${task.title}」`
      );
      await loadTasks();
    } catch (err) {
      notify(err instanceof Error ? err.message : '认领失败', 'error');
    } finally {
      setClaimingId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">工作室任务大厅</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            浏览工作室发布的各项任务，自主认领或查看管理员指派给您的工作与补助
          </p>
        </div>
        {user?.isAdmin && (
          <button
            type="button"
            onClick={() => setCreateModalOpen(true)}
            className="px-4 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 shadow-sm flex items-center gap-2 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>发布新任务</span>
          </button>
        )}
      </div>

      {/* Studio Announcement */}
      {settings.studio_announcement && (
        <div className="p-4 rounded-2xl bg-gradient-to-r from-indigo-600 to-indigo-500 text-white shadow-sm flex items-start gap-3">
          <Megaphone className="w-5 h-5 shrink-0 mt-0.5 opacity-90" />
          <div className="text-sm leading-relaxed font-medium">
            {settings.studio_announcement}
          </div>
        </div>
      )}

      {/* Filter Bar */}
      <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
          <div className="relative flex-1 max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索任务标题、描述或分类..."
              className="w-full pl-9 pr-3.5 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategoryFilter(cat)}
                className={`px-3 py-1.5 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                  categoryFilter === cat
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {cat === 'all' ? '全部分类' : cat}
              </button>
            ))}
          </div>
        </div>

        <label className="flex items-center gap-2 text-sm font-medium text-slate-700 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={claimableOnly}
            onChange={(e) => setClaimableOnly(e.target.checked)}
            className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500"
          />
          <span>仅看我可认领的任务</span>
        </label>
      </div>

      {/* Task Cards Grid */}
      {loading ? (
        <div className="py-16 text-center text-sm text-slate-500">正在加载任务大厅...</div>
      ) : filteredTasks.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center space-y-2">
          <div className="text-base font-semibold text-slate-700">暂无符合条件的任务</div>
          <p className="text-xs text-slate-500">
            可尝试清除筛选条件，或联系管理员发布新的工作室任务
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filteredTasks.map((task) => {
            const hasQuota =
              task.maxAssignees === null || task.activeAssigneeCount < task.maxAssignees;
            const canSelfClaim =
              task.allowSelfClaim &&
              (task.status === 'open' || task.status === 'in_progress') &&
              hasQuota &&
              !task.myAssignment;

            return (
              <div
                key={task.id}
                onClick={() => setSelectedTaskId(task.id)}
                className="group bg-white rounded-2xl border border-slate-200 hover:border-indigo-300 hover:shadow-md transition-all p-5 flex flex-col justify-between gap-4 cursor-pointer"
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`px-2 py-0.5 text-[11px] font-semibold rounded-full ${
                          TASK_STATUS_META[task.status].badge
                        }`}
                      >
                        {TASK_STATUS_META[task.status].label}
                      </span>
                      <span
                        className={`px-2 py-0.5 text-[11px] font-medium rounded-full border ${
                          PRIORITY_META[task.priority].badge
                        }`}
                      >
                        {PRIORITY_META[task.priority].label}
                      </span>
                      <span className="px-2 py-0.5 text-[11px] font-medium rounded-full bg-slate-100 text-slate-600">
                        {task.category}
                      </span>
                    </div>

                    {task.requireReview ? (
                      <span
                        title="提交后需管理员验收通过"
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded-full"
                      >
                        <ShieldCheck className="w-3 h-3" />
                        需验收
                      </span>
                    ) : (
                      <span
                        title="关闭验收：点击完成即刻计入待结算补助"
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full"
                      >
                        <Zap className="w-3 h-3" />
                        免验收
                      </span>
                    )}
                  </div>

                  <div>
                    <h3 className="text-base font-bold text-slate-900 group-hover:text-indigo-600 transition-colors line-clamp-1">
                      {task.title}
                    </h3>
                    <p className="text-xs text-slate-500 mt-1 line-clamp-2 min-h-[32px]">
                      {task.description || '点击查看详细任务要求...'}
                    </p>
                  </div>
                </div>

                <div className="space-y-3 pt-2 border-t border-slate-100">
                  <div className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-1.5 font-bold text-amber-700 bg-amber-50 px-2.5 py-1 rounded-lg border border-amber-200/70">
                      <Coins className="w-3.5 h-3.5" />
                      <span>基础补助 {formatCurrency(task.baseSubsidyCents)}</span>
                    </div>

                    <div className="flex items-center gap-3 text-slate-500">
                      <span className="inline-flex items-center gap-1">
                        <Users className="w-3.5 h-3.5" />
                        {task.activeAssigneeCount}/
                        {task.maxAssignees === null ? '∞' : task.maxAssignees}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="w-3.5 h-3.5" />
                        {task.dueDate ? formatDateOnly(task.dueDate) : '不限期'}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    {task.myAssignment ? (
                      <div className="w-full flex items-center justify-between px-3 py-1.5 rounded-xl bg-indigo-50/80 border border-indigo-200/80 text-xs">
                        <span className="font-semibold text-indigo-950">
                          我已参与 · {ASSIGNMENT_STATUS_META[task.myAssignment.status].label}
                        </span>
                        {task.myAssignment.effectiveSubsidyCents !== null && (
                          <span className="font-bold text-indigo-700">
                            实得 {formatCurrency(task.myAssignment.effectiveSubsidyCents)}
                          </span>
                        )}
                      </div>
                    ) : canSelfClaim ? (
                      <button
                        type="button"
                        disabled={claimingId === task.id}
                        onClick={(e) => void handleQuickClaim(e, task)}
                        className="w-full py-2 rounded-xl bg-slate-900 hover:bg-indigo-600 text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                      >
                        {claimingId === task.id
                          ? '认领中...'
                          : task.requireClaimApproval
                          ? '申请认领该任务'
                          : '立即认领任务'}
                      </button>
                    ) : (
                      <div className="w-full py-1.5 text-center rounded-xl bg-slate-100 text-slate-500 text-xs font-medium">
                        {!task.allowSelfClaim
                          ? '仅限管理员指派'
                          : !hasQuota
                          ? '参与名额已满'
                          : '查看任务详情'}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <TaskDetailDrawer
        taskId={selectedTaskId}
        onClose={() => setSelectedTaskId(null)}
        onUpdated={() => void loadTasks()}
      />

      <TaskFormModal
        open={createModalOpen}
        editingTask={null}
        onClose={() => setCreateModalOpen(false)}
        onSaved={() => void loadTasks()}
      />
    </div>
  );
}
