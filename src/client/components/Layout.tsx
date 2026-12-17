import React, { useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import {
  Briefcase,
  CheckCircle2,
  ClipboardCheck,
  Coins,
  KeyRound,
  LayoutGrid,
  LogOut,
  Menu,
  Settings,
  ShieldCheck,
  Sparkles,
  UserCheck,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';

export function Layout() {
  const { user, settings, devAuthEnabled, logout, devLogin, toasts, dismissToast } = useApp();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  if (!user) return <Outlet />;

  const navLinkClass = ({ isActive }: { isActive: boolean }) =>
    `flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors ${
      isActive
        ? 'bg-indigo-600 text-white shadow-sm'
        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
    }`;

  const navigationContent = (
    <div className="flex flex-col h-full">
      <div className="px-5 py-5 border-b border-slate-200/80">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-sm">
            <Sparkles className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-base font-bold text-slate-900 truncate">
              {settings.studio_name}
            </h1>
            <p className="text-xs text-slate-500 truncate">任务分配与补助面板</p>
          </div>
        </div>
      </div>

      <nav className="flex-1 px-3 py-4 space-y-6 overflow-y-auto">
        <div className="space-y-1">
          <div className="px-3 pb-1 text-xs font-semibold text-slate-400 uppercase tracking-wider">
            成员工作区
          </div>
          <NavLink
            to="/"
            end
            className={navLinkClass}
            onClick={() => setMobileMenuOpen(false)}
          >
            <LayoutGrid className="w-4 h-4" />
            <span>任务大厅</span>
          </NavLink>
          <NavLink
            to="/workspace"
            className={navLinkClass}
            onClick={() => setMobileMenuOpen(false)}
          >
            <Briefcase className="w-4 h-4" />
            <span>我的任务与补助</span>
          </NavLink>
        </div>

        {user.isAdmin && (
          <div className="space-y-1">
            <div className="px-3 pb-1 flex items-center gap-1.5 text-xs font-semibold text-indigo-600 uppercase tracking-wider">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>管理员控制台</span>
            </div>
            <NavLink
              to="/admin/tasks"
              className={navLinkClass}
              onClick={() => setMobileMenuOpen(false)}
            >
              <UserCheck className="w-4 h-4" />
              <span>任务管理与指派</span>
            </NavLink>
            <NavLink
              to="/admin/reviews"
              className={navLinkClass}
              onClick={() => setMobileMenuOpen(false)}
            >
              <ClipboardCheck className="w-4 h-4" />
              <span>验收与认领审批</span>
            </NavLink>
            <NavLink
              to="/admin/subsidies"
              className={navLinkClass}
              onClick={() => setMobileMenuOpen(false)}
            >
              <Coins className="w-4 h-4" />
              <span>补助核算台账</span>
            </NavLink>
            <NavLink
              to="/admin/settings"
              className={navLinkClass}
              onClick={() => setMobileMenuOpen(false)}
            >
              <Settings className="w-4 h-4" />
              <span>认证与流程开关</span>
            </NavLink>
          </div>
        )}
      </nav>

      <div className="p-3 border-t border-slate-200 bg-slate-50/70 space-y-3">
        {devAuthEnabled && (
          <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200/80 space-y-1.5">
            <div className="text-[11px] font-semibold text-amber-800">
              本地调试快捷切换身份
            </div>
            <div className="grid grid-cols-3 gap-1">
              <button
                type="button"
                onClick={() => void devLogin('admin')}
                className="px-1.5 py-1 text-[11px] font-medium rounded bg-white border border-amber-200 text-amber-900 hover:bg-amber-100 cursor-pointer"
              >
                林社长(管)
              </button>
              <button
                type="button"
                onClick={() => void devLogin('member_alice')}
                className="px-1.5 py-1 text-[11px] font-medium rounded bg-white border border-amber-200 text-amber-900 hover:bg-amber-100 cursor-pointer"
              >
                陈晓(成员)
              </button>
              <button
                type="button"
                onClick={() => void devLogin('member_bob')}
                className="px-1.5 py-1 text-[11px] font-medium rounded bg-white border border-amber-200 text-amber-900 hover:bg-amber-100 cursor-pointer"
              >
                周宇(成员)
              </button>
            </div>
          </div>
        )}

        <div className="flex items-center justify-between gap-2 px-2 py-1.5">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-sm font-semibold text-slate-900 truncate">
                {user.displayName}
              </span>
              {user.isAdmin && (
                <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-indigo-100 text-indigo-700">
                  管理员
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 truncate">
              {user.email || `@${user.username}`}
            </p>
          </div>
          <div className="flex items-center gap-1">
            {user.hasPassword && (
              <NavLink
                to="/account/security"
                title="修改账号或密码"
                onClick={() => setMobileMenuOpen(false)}
                className="p-2 rounded-lg text-slate-500 hover:text-indigo-600 hover:bg-indigo-50 transition-colors"
              >
                <KeyRound className="w-4 h-4" />
              </NavLink>
            )}
            <button
              type="button"
              onClick={() => void logout()}
              title="退出登录"
              className="p-2 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-slate-50">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-white border-r border-slate-200 z-20">
        {navigationContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative w-72 max-w-[85vw] bg-white h-full shadow-xl z-50">
            {navigationContent}
          </div>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        <header className="lg:hidden sticky top-0 z-10 bg-white/90 backdrop-blur border-b border-slate-200 px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100"
            >
              <Menu className="w-5 h-5" />
            </button>
            <span className="font-bold text-slate-900 text-sm truncate">
              {settings.studio_name}
            </span>
          </div>
          <span className="text-xs text-slate-600 font-medium">{user.displayName}</span>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
          <Outlet />
        </main>
      </div>

      {/* Toast Notifications */}
      <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-sm w-full pointer-events-none px-4 sm:px-0">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto flex items-center justify-between gap-3 px-4 py-3 rounded-xl shadow-lg border text-sm font-medium transition-all ${
              t.type === 'error'
                ? 'bg-rose-600 text-white border-rose-700'
                : t.type === 'info'
                ? 'bg-slate-800 text-white border-slate-700'
                : 'bg-emerald-600 text-white border-emerald-700'
            }`}
          >
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{t.message}</span>
            </div>
            <button
              type="button"
              onClick={() => dismissToast(t.id)}
              className="opacity-80 hover:opacity-100 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
