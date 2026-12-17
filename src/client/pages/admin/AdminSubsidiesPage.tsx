import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Coins, Download, RotateCcw, Wallet } from 'lucide-react';
import { apiFetch, formatDateTime } from '../../lib/api';
import { useApp } from '../../context/AppContext';
import { formatCurrency } from '@shared/subsidy';
import type { AdminLedgerRecord, AdminMemberSubsidySummary } from '@shared/types';

interface LedgerResponse {
  totalPendingCents: number;
  totalSettledCents: number;
  summaryByMember: AdminMemberSubsidySummary[];
  records: AdminLedgerRecord[];
}

export function AdminSubsidiesPage() {
  const { notify } = useApp();
  const [ledger, setLedger] = useState<LedgerResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const [userFilter, setUserFilter] = useState('all');
  const [settlementFilter, setSettlementFilter] = useState('all');
  const [monthFilter, setMonthFilter] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const buildQuery = useCallback(() => {
    const params = new URLSearchParams();
    if (userFilter !== 'all') params.set('userId', userFilter);
    if (settlementFilter !== 'all') params.set('settlementStatus', settlementFilter);
    if (monthFilter) params.set('month', monthFilter);
    const qs = params.toString();
    return qs ? `?${qs}` : '';
  }, [userFilter, settlementFilter, monthFilter]);

  const loadLedger = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<LedgerResponse>(`/api/subsidies/ledger${buildQuery()}`);
      setLedger(res);
      setSelectedIds(new Set());
    } catch (err) {
      notify(err instanceof Error ? err.message : '加载补助台账失败', 'error');
    } finally {
      setLoading(false);
    }
  }, [buildQuery, notify]);

  useEffect(() => {
    void loadLedger();
  }, [loadLedger]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (!ledger) return;
    if (selectedIds.size === ledger.records.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(ledger.records.map((r) => r.assignmentId)));
    }
  };

  const handleBatchSettle = async (action: 'settle' | 'unsettle') => {
    if (selectedIds.size === 0) return;
    setBusy(true);
    try {
      await apiFetch('/api/subsidies/settle', {
        method: 'POST',
        body: JSON.stringify({
          assignmentIds: Array.from(selectedIds),
          action,
        }),
      });
      notify(
        action === 'settle'
          ? `已将选中的 ${selectedIds.size} 笔补助标记为已结算发放`
          : `已撤销 ${selectedIds.size} 笔补助的结算状态`
      );
      await loadLedger();
    } catch (err) {
      notify(err instanceof Error ? err.message : '批量结算操作失败', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">工作室补助核算与结算台账</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            汇总所有已完成任务的“任务基础补助 + 针对成员的个人补助”，支持批量标记发放与导出 CSV 财务表
          </p>
        </div>

        <a
          href={`/api/subsidies/export${buildQuery()}`}
          className="px-4 py-2.5 rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 shadow-sm inline-flex items-center gap-2"
        >
          <Download className="w-4 h-4" />
          <span>导出当前筛选 CSV 报表</span>
        </a>
      </div>

      {/* Totals & Filter Bar */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-white p-5 rounded-2xl border border-amber-200 flex items-center justify-between">
          <div>
            <div className="text-xs font-semibold text-amber-800">当前筛选 · 待结算发放总额</div>
            <div className="text-2xl font-extrabold text-amber-700 mt-1">
              {formatCurrency(ledger?.totalPendingCents ?? 0)}
            </div>
          </div>
          <Coins className="w-8 h-8 text-amber-500 opacity-80" />
        </div>

        <div className="bg-white p-5 rounded-2xl border border-emerald-200 flex items-center justify-between">
          <div>
            <div className="text-xs font-semibold text-emerald-800">当前筛选 · 已结算发放总额</div>
            <div className="text-2xl font-extrabold text-emerald-700 mt-1">
              {formatCurrency(ledger?.totalSettledCents ?? 0)}
            </div>
          </div>
          <Wallet className="w-8 h-8 text-emerald-500 opacity-80" />
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white p-4 rounded-2xl border border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <select
            value={settlementFilter}
            onChange={(e) => setSettlementFilter(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
          >
            <option value="all">全部结算状态</option>
            <option value="pending">仅看待发放结算</option>
            <option value="settled">仅看已结算</option>
          </select>

          <select
            value={userFilter}
            onChange={(e) => setUserFilter(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
          >
            <option value="all">全部成员</option>
            {(ledger?.summaryByMember ?? []).map((m) => (
              <option key={m.userId} value={m.userId}>
                {m.displayName} (@{m.username})
              </option>
            ))}
          </select>

          <input
            type="month"
            value={monthFilter}
            onChange={(e) => setMonthFilter(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
          />
          {monthFilter && (
            <button
              type="button"
              onClick={() => setMonthFilter('')}
              className="text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
            >
              清除月份
            </button>
          )}
        </div>

        {selectedIds.size > 0 && (
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-slate-600">
              已选 {selectedIds.size} 笔
            </span>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleBatchSettle('settle')}
              className="px-3.5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 inline-flex items-center gap-1 cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>批量标记已发放</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleBatchSettle('unsettle')}
              className="px-3 py-2 rounded-xl border border-slate-300 text-slate-700 text-xs font-medium hover:bg-slate-50 inline-flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>撤销结算</span>
            </button>
          </div>
        )}
      </div>

      {/* Per-Member Aggregated Summary */}
      {ledger && ledger.summaryByMember.length > 0 && (
        <div className="space-y-2.5">
          <h2 className="text-sm font-bold text-slate-800">按成员汇总</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {ledger.summaryByMember.map((m) => (
              <div
                key={m.userId}
                className="bg-white p-4 rounded-xl border border-slate-200 flex items-center justify-between"
              >
                <div>
                  <div className="font-bold text-slate-900 text-sm">{m.displayName}</div>
                  <div className="text-xs text-slate-400">
                    已完成 {m.completedTaskCount} 项任务
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-sm font-extrabold text-amber-700">
                    待发 {formatCurrency(m.pendingSettlementCents)}
                  </div>
                  <div className="text-xs text-emerald-700">
                    已发 {formatCurrency(m.settledTotalCents)}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Detailed Ledger Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-500">
                <th className="py-3 px-4 w-10">
                  <input
                    type="checkbox"
                    checked={
                      Boolean(ledger?.records.length) &&
                      selectedIds.size === ledger?.records.length
                    }
                    onChange={toggleSelectAll}
                    className="w-4 h-4 rounded text-indigo-600"
                  />
                </th>
                <th className="py-3 px-4">成员</th>
                <th className="py-3 px-4">完成任务</th>
                <th className="py-3 px-4">任务基础补助</th>
                <th className="py-3 px-4">成员个人补助</th>
                <th className="py-3 px-4">最终应发</th>
                <th className="py-3 px-4">状态</th>
                <th className="py-3 px-4">完成/结算时间</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading || !ledger ? (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-xs text-slate-400">
                    正在加载补助台账...
                  </td>
                </tr>
              ) : ledger.records.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-xs text-slate-400">
                    暂无已完成任务的补助结算记录
                  </td>
                </tr>
              ) : (
                ledger.records.map((r) => (
                  <tr key={r.assignmentId} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4">
                      <input
                        type="checkbox"
                        checked={selectedIds.has(r.assignmentId)}
                        onChange={() => toggleSelect(r.assignmentId)}
                        className="w-4 h-4 rounded text-indigo-600"
                      />
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-bold text-slate-900">{r.displayName}</div>
                      <div className="text-xs text-slate-400">@{r.username}</div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-800">{r.taskTitle}</div>
                      <div className="text-xs text-slate-400">{r.taskCategory}</div>
                    </td>
                    <td className="py-3 px-4 text-slate-600">
                      {formatCurrency(r.baseSubsidyCents)}
                    </td>
                    <td className="py-3 px-4">
                      {r.memberSubsidyMode === 'override' ? (
                        <span className="text-xs font-semibold text-indigo-700">
                          独立核定 {formatCurrency(r.memberSubsidyCents)}
                        </span>
                      ) : r.memberSubsidyCents !== 0 ? (
                        <span
                          className={`text-xs font-semibold ${
                            r.memberSubsidyCents > 0 ? 'text-emerald-700' : 'text-rose-600'
                          }`}
                        >
                          {r.memberSubsidyCents > 0 ? '+' : ''}
                          {formatCurrency(r.memberSubsidyCents)}
                        </span>
                      ) : (
                        <span className="text-slate-400 text-xs">—</span>
                      )}
                      {r.memberSubsidyNote && (
                        <div className="text-[11px] text-slate-400">{r.memberSubsidyNote}</div>
                      )}
                    </td>
                    <td className="py-3 px-4 font-extrabold text-slate-900">
                      {formatCurrency(r.effectiveSubsidyCents)}
                    </td>
                    <td className="py-3 px-4">
                      {r.settlementStatus === 'settled' ? (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 bg-emerald-50 px-2.5 py-0.5 rounded-full">
                          <CheckCircle2 className="w-3 h-3" />
                          已结算
                        </span>
                      ) : (
                        <span className="text-xs font-semibold text-amber-700 bg-amber-50 px-2.5 py-0.5 rounded-full">
                          待发放
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-500">
                      <div>完成: {formatDateTime(r.completedAt)}</div>
                      {r.settledAt && (
                        <div className="text-emerald-700">
                          结算: {formatDateTime(r.settledAt)}
                        </div>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
