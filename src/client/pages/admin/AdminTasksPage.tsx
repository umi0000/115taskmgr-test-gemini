import React, { useCallback, useEffect, useState } from 'react';
import {
  Archive,
  Edit3,
  Plus,
  ShieldCheck,
  Trash2,
  UserPlus,
  Zap,
} from 'lucide-react';
import {
  apiFetch,
  formatDateOnly,
  PRIORITY_META,
  TASK_STATUS_META,
} from '../../lib/api';
import { useApp } from '../../context/AppContext';
import { formatCurrency } from '@shared/subsidy';
import { TaskFormModal } from '../../components/TaskFormModal';
import { TaskDetailDrawer } from '../../components/TaskDetailDrawer';
import type { TaskSummary } from '@shared/types';

export function AdminTasksPage() {
  const { notify } = useApp();
  const [tasks, setTasks] = useState<TaskSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('all');

  const [formOpen, setFormOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<TaskSummary | null>(null);
  const [drawerTaskId, setDrawerTaskId] = useState<string | null>(null);

  const loadTasks = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ tasks: TaskSummary[] }>(
        '/api/tasks?includeArchived=true'
      );
      setTasks(res.tasks);
    } catch (err) {
      notify(err instanceof Error ? err.message : '获取任务管理列表失败', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadTasks();
  }, [loadTasks]);

  const handleToggleRequireReview = async (task: TaskSummary) => {
    const nextVal = !task.requireReview;
    try {
      await apiFetch(`/api/tasks/${task.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ requireReview: nextVal }),
      });
      notify(
        nextVal
          ? `已开启「${task.title}」的管理员验收要求`
          : `已关闭「${task.title}」的验收要求（待验收项已自动放行完成）`
      );
      await loadTasks();
    } catch (err) {
      notify(err instanceof Error ? err.message : '切换验收开关失败', 'error');
    }
  };

  const handleArchiveTask = async (task: TaskSummary) => {
    try {
      await apiFetch(`/api/tasks/${task.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'archived' }),
      });
      notify(`任务「${task.title}」已归档`, 'info');
      await loadTasks();
    } catch (err) {
      notify(err instanceof Error ? err.message : '归档失败', 'error');
    }
  };

  const handleDeleteTask = async (task: TaskSummary) => {
    if (!window.confirm(`确定要彻底删除任务「${task.title}」吗？此操作不可撤销。`)) {
      return;
    }
    try {
      await apiFetch(`/api/tasks/${task.id}`, { method: 'DELETE' });
      notify(`任务「${task.title}」已删除`, 'info');
      await loadTasks();
    } catch (err) {
      notify(err instanceof Error ? err.message : '删除失败', 'error');
    }
  };

  const filtered =
    statusFilter === 'all' ? tasks : tasks.filter((t) => t.status === statusFilter);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">任务管理与成员指派</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            增删查改全部任务，一键自定义开启或关闭单任务验收开关，指派成员并单独配置个人补助
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setEditingTask(null);
            setFormOpen(true);
          }}
          className="px-4 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 shadow-sm flex items-center gap-2 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>新建工作室任务</span>
        </button>
      </div>

      {/* Status Filter Pills */}
      <div className="flex flex-wrap items-center gap-2">
        {[
          { key: 'all', label: '全部状态' },
          { key: 'open', label: '开放认领' },
          { key: 'in_progress', label: '进行中' },
          { key: 'draft', label: '草稿' },
          { key: 'completed', label: '已结项' },
          { key: 'archived', label: '已归档' },
        ].map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setStatusFilter(tab.key)}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
              statusFilter === tab.key
                ? 'bg-slate-900 text-white'
                : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-500">
                <th className="py-3.5 px-4">任务信息</th>
                <th className="py-3.5 px-4">状态 / 优先级</th>
                <th className="py-3.5 px-4">任务基础补助</th>
                <th className="py-3.5 px-4">参与人数</th>
                <th className="py-3.5 px-4">验收开关 (点击切换)</th>
                <th className="py-3.5 px-4 text-right">管理操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-slate-400 text-xs">
                    正在加载任务数据...
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-slate-400 text-xs">
                    暂无任务记录，点击右上角「新建工作室任务」发布
                  </td>
                </tr>
              ) : (
                filtered.map((task) => (
                  <tr key={task.id} className="hover:bg-slate-50/70">
                    <td className="py-3.5 px-4 max-w-xs">
                      <button
                        type="button"
                        onClick={() => setDrawerTaskId(task.id)}
                        className="font-bold text-slate-900 hover:text-indigo-600 text-left block truncate max-w-full cursor-pointer"
                      >
                        {task.title}
                      </button>
                      <div className="text-xs text-slate-400 mt-0.5 flex items-center gap-2">
                        <span>{task.category}</span>
                        <span>·</span>
                        <span>截止: {formatDateOnly(task.dueDate)}</span>
                        {!task.allowSelfClaim && (
                          <span className="text-amber-700 bg-amber-50 px-1.5 rounded">
                            仅指派
                          </span>
                        )}
                      </div>
                    </td>

                    <td className="py-3.5 px-4">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`px-2 py-0.5 text-xs font-semibold rounded-full ${
                            TASK_STATUS_META[task.status].badge
                          }`}
                        >
                          {TASK_STATUS_META[task.status].label}
                        </span>
                        <span
                          className={`px-2 py-0.5 text-[11px] rounded-full border ${
                            PRIORITY_META[task.priority].badge
                          }`}
                        >
                          {PRIORITY_META[task.priority].label}
                        </span>
                      </div>
                    </td>

                    <td className="py-3.5 px-4 font-bold text-slate-900">
                      {formatCurrency(task.baseSubsidyCents)}
                      <span className="text-xs font-normal text-slate-400">/人</span>
                    </td>

                    <td className="py-3.5 px-4 text-xs text-slate-600">
                      <div className="font-semibold text-slate-900">
                        {task.activeAssigneeCount} /{' '}
                        {task.maxAssignees === null ? '不限' : task.maxAssignees}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        已完成 {task.completedAssigneeCount}
                        {task.pendingReviewCount > 0 && (
                          <span className="text-purple-600 font-semibold ml-1">
                            · 待审 {task.pendingReviewCount}
                          </span>
                        )}
                      </div>
                    </td>

                    <td className="py-3.5 px-4">
                      <button
                        type="button"
                        onClick={() => void handleToggleRequireReview(task)}
                        title="点击一键开启或关闭该任务的验收流程"
                        className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold border transition-colors cursor-pointer ${
                          task.requireReview
                            ? 'bg-indigo-50 text-indigo-700 border-indigo-200 hover:bg-indigo-100'
                            : 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                        }`}
                      >
                        {task.requireReview ? (
                          <>
                            <ShieldCheck className="w-3.5 h-3.5" />
                            <span>开启验收</span>
                          </>
                        ) : (
                          <>
                            <Zap className="w-3.5 h-3.5" />
                            <span>免验收直通</span>
                          </>
                        )}
                      </button>
                    </td>

                    <td className="py-3.5 px-4 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setDrawerTaskId(task.id)}
                          className="px-2.5 py-1.5 rounded-lg bg-indigo-50 text-indigo-700 hover:bg-indigo-100 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <UserPlus className="w-3.5 h-3.5" />
                          <span>指派/补助</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingTask(task);
                            setFormOpen(true);
                          }}
                          title="编辑任务"
                          className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        {task.status !== 'archived' && (
                          <button
                            type="button"
                            onClick={() => void handleArchiveTask(task)}
                            title="归档任务"
                            className="p-1.5 rounded-lg text-slate-500 hover:text-amber-700 hover:bg-amber-50 cursor-pointer"
                          >
                            <Archive className="w-4 h-4" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleDeleteTask(task)}
                          title="删除任务"
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <TaskFormModal
        open={formOpen}
        editingTask={editingTask}
        onClose={() => {
          setFormOpen(false);
          setEditingTask(null);
        }}
        onSaved={() => void loadTasks()}
      />

      <TaskDetailDrawer
        taskId={drawerTaskId}
        onClose={() => setDrawerTaskId(null)}
        onUpdated={() => void loadTasks()}
      />
    </div>
  );
}
