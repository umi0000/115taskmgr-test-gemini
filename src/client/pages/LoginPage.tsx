import React, { useState } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  KeyRound,
  Lock,
  ShieldCheck,
  Sparkles,
  User,
  Users,
} from 'lucide-react';
import { useApp } from '../context/AppContext';

export function LoginPage() {
  const {
    user,
    settings,
    oidc,
    devAuthEnabled,
    passwordLogin,
    devLogin,
    notify,
  } = useApp();
  const [searchParams] = useSearchParams();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);

  if (user) {
    if (user.mustChangeCredentials) {
      return <Navigate to="/force-change-credentials" replace />;
    }
    return <Navigate to="/" replace />;
  }

  const errorParam = searchParams.get('error');
  const displayError = formError || errorParam;

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    setBusy(true);
    try {
      await passwordLogin(username, password);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : '账号或密码错误');
    } finally {
      setBusy(false);
    }
  };

  const handleDevPreset = async (preset: 'admin' | 'member_alice' | 'member_bob') => {
    setBusy(true);
    try {
      await devLogin(preset);
    } catch (err) {
      notify(err instanceof Error ? err.message : '登录失败', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 via-indigo-50/40 to-slate-100 flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-3xl shadow-xl border border-slate-200/80 p-8 space-y-6">
        <div className="text-center space-y-2">
          <div className="w-14 h-14 rounded-2xl bg-indigo-600 text-white flex items-center justify-center mx-auto shadow-md">
            <Sparkles className="w-7 h-7" />
          </div>
          <h1 className="text-2xl font-extrabold text-slate-900 tracking-tight">
            {settings.studio_name}
          </h1>
          <p className="text-sm text-slate-500">
            工作室任务发布、认领指派与双层补助结算平台
          </p>
        </div>

        {displayError && (
          <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold">登录提示</div>
              <div className="mt-0.5">{displayError}</div>
            </div>
          </div>
        )}

        {/* 本地账号密码登录表单 */}
        <form onSubmit={handlePasswordSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              登录账号
            </label>
            <div className="relative">
              <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-2.5" />
              <input
                type="text"
                required
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="请输入账号"
                className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              登录密码
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-2.5" />
              <input
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="请输入密码"
                className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={busy}
            className="w-full py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-sm shadow-sm transition-colors cursor-pointer disabled:opacity-50"
          >
            {busy ? '正在验证...' : '账号密码登录'}
          </button>
        </form>

        {/* 当管理员在后台启用并配置好 Keycloak OIDC 时展示 SSO 入口 */}
        {oidc.enabled && (
          <div className="space-y-4">
            <div className="relative flex items-center py-1">
              <div className="flex-grow border-t border-slate-200" />
              <span className="shrink-0 mx-3 text-xs text-slate-400">或通过企业统一身份认证</span>
              <div className="flex-grow border-t border-slate-200" />
            </div>

            <a
              href="/api/auth/login"
              className="w-full py-2.5 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-semibold text-sm shadow-sm flex items-center justify-center gap-2.5 transition-colors"
            >
              <KeyRound className="w-4 h-4" />
              <span>{oidc.buttonText}</span>
            </a>
          </div>
        )}

        {devAuthEnabled && (
          <div className="pt-4 border-t border-slate-200 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-amber-800 bg-amber-100 px-2.5 py-0.5 rounded-full">
                开发快捷角色切换已启用
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleDevPreset('admin')}
                className="py-2 px-2 rounded-xl border border-indigo-200 bg-indigo-50/60 hover:bg-indigo-100/70 text-center text-xs font-bold text-indigo-900 cursor-pointer"
              >
                <ShieldCheck className="w-4 h-4 text-indigo-600 mx-auto mb-0.5" />
                林社长(管)
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={() => void handleDevPreset('member_alice')}
                className="py-2 px-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-center text-xs font-bold text-slate-800 cursor-pointer"
              >
                <Users className="w-4 h-4 text-slate-500 mx-auto mb-0.5" />
                陈晓(成员)
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={() => void handleDevPreset('member_bob')}
                className="py-2 px-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-center text-xs font-bold text-slate-800 cursor-pointer"
              >
                <Users className="w-4 h-4 text-slate-500 mx-auto mb-0.5" />
                周宇(成员)
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
