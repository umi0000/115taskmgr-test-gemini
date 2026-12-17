import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  KeyRound,
  PlugZap,
  Save,
  ShieldCheck,
  Sliders,
  UserPlus,
  Users,
} from 'lucide-react';
import { apiFetch, formatDateTime } from '../../lib/api';
import { useApp } from '../../context/AppContext';
import type {
  AdminOidcConfigView,
  AuthUser,
  ManualRoleOverride,
  SystemSettingsShape,
} from '@shared/types';

export function AdminSettingsPage() {
  const { user: currentUser, settings, refreshMeta, notify } = useApp();
  const [form, setForm] = useState<SystemSettingsShape>(settings);
  const [savingSettings, setSavingSettings] = useState(false);

  // Keycloak OIDC form state
  const [oidcForm, setOidcForm] = useState<AdminOidcConfigView>({
    enabled: false,
    buttonText: '使用 Keycloak 统一身份认证 (SSO) 登录',
    issuerUrl: '',
    clientId: '',
    hasClientSecret: false,
    redirectUri: '',
    scopes: 'openid profile email roles',
    adminRoles: 'admin,studio-admin',
  });
  const [newClientSecret, setNewClientSecret] = useState('');
  const [clearClientSecret, setClearClientSecret] = useState(false);
  const [savingOidc, setSavingOidc] = useState(false);
  const [testingOidc, setTestingOidc] = useState(false);

  // Members management state
  const [members, setMembers] = useState<AuthUser[]>([]);
  const [loadingMembers, setLoadingMembers] = useState(true);
  const [showCreateUser, setShowCreateUser] = useState(false);
  const [newUsername, setNewUsername] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newIsAdmin, setNewIsAdmin] = useState(false);
  const [newMustChange, setNewMustChange] = useState(true);
  const [creatingUser, setCreatingUser] = useState(false);

  useEffect(() => {
    setForm(settings);
  }, [settings]);

  const loadOidcConfig = useCallback(async () => {
    try {
      const res = await apiFetch<{ oidc: AdminOidcConfigView }>('/api/settings/oidc');
      setOidcForm(res.oidc);
      setNewClientSecret('');
      setClearClientSecret(false);
    } catch (err) {
      notify(err instanceof Error ? err.message : '加载 Keycloak 配置失败', 'error');
    }
  }, [notify]);

  const loadMembers = useCallback(async () => {
    setLoadingMembers(true);
    try {
      const res = await apiFetch<{ users: AuthUser[] }>('/api/users');
      setMembers(res.users);
    } catch (err) {
      notify(err instanceof Error ? err.message : '加载成员列表失败', 'error');
    } finally {
      setLoadingMembers(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadOidcConfig();
    void loadMembers();
  }, [loadOidcConfig, loadMembers]);

  const autoCallbackUrl = `${window.location.origin}/api/auth/callback`;

  const handleCopyCallbackUrl = async () => {
    try {
      await navigator.clipboard.writeText(oidcForm.redirectUri || autoCallbackUrl);
      notify('已复制回调地址，可直接粘贴到 Keycloak Client 的 Valid redirect URIs');
    } catch {
      notify('复制失败，请手动选中复制', 'info');
    }
  };

  const handleTestOidcConnection = async () => {
    if (!oidcForm.issuerUrl.trim()) {
      notify('请先填写 Keycloak Realm Issuer URL', 'error');
      return;
    }
    setTestingOidc(true);
    try {
      const res = await apiFetch<{ issuer: string }>('/api/settings/oidc/test', {
        method: 'POST',
        body: JSON.stringify({ issuerUrl: oidcForm.issuerUrl.trim() }),
      });
      notify(`连接成功！已识别 Keycloak Issuer: ${res.issuer}`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Keycloak 连通性测试失败', 'error');
    } finally {
      setTestingOidc(false);
    }
  };

  const handleSaveOidc = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingOidc(true);
    try {
      const res = await apiFetch<{ oidc: AdminOidcConfigView }>('/api/settings/oidc', {
        method: 'PUT',
        body: JSON.stringify({
          enabled: oidcForm.enabled,
          buttonText: oidcForm.buttonText,
          issuerUrl: oidcForm.issuerUrl,
          clientId: oidcForm.clientId,
          newClientSecret: newClientSecret || undefined,
          clearClientSecret,
          redirectUri: oidcForm.redirectUri,
          scopes: oidcForm.scopes,
          adminRoles: oidcForm.adminRoles,
        }),
      });
      setOidcForm(res.oidc);
      setNewClientSecret('');
      setClearClientSecret(false);
      await refreshMeta();
      notify('Keycloak OIDC 配置已保存并实时生效');
    } catch (err) {
      notify(err instanceof Error ? err.message : '保存 Keycloak 配置失败', 'error');
    } finally {
      setSavingOidc(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      await apiFetch('/api/settings', {
        method: 'PUT',
        body: JSON.stringify(form),
      });
      await refreshMeta();
      notify('全局流程开关与工作室设置已保存');
    } catch (err) {
      notify(err instanceof Error ? err.message : '保存设置失败', 'error');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleCreateLocalUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingUser(true);
    try {
      await apiFetch('/api/users', {
        method: 'POST',
        body: JSON.stringify({
          username: newUsername.trim(),
          displayName: newDisplayName.trim(),
          email: newEmail.trim(),
          password: newPassword,
          isAdmin: newIsAdmin,
          mustChangeCredentials: newMustChange,
        }),
      });
      notify(`已创建成员账号 ${newDisplayName} (@${newUsername})`);
      setShowCreateUser(false);
      setNewUsername('');
      setNewDisplayName('');
      setNewEmail('');
      setNewPassword('');
      setNewIsAdmin(false);
      setNewMustChange(true);
      await loadMembers();
    } catch (err) {
      notify(err instanceof Error ? err.message : '创建成员失败', 'error');
    } finally {
      setCreatingUser(false);
    }
  };

  const handleResetMemberPassword = async (member: AuthUser) => {
    const pwd = window.prompt(
      `请输入【${member.displayName} (@${member.username})】的新登录密码（至少 6 位，重置后对方下次登录需修改密码）：`,
      ''
    );
    if (pwd === null) return;
    if (pwd.length < 6) {
      notify('密码长度不能少于 6 位', 'error');
      return;
    }
    try {
      await apiFetch(`/api/users/${member.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          resetPassword: pwd,
          mustChangeCredentials: member.id !== currentUser?.id,
        }),
      });
      notify(`已重置【${member.displayName}】的登录密码`);
      await loadMembers();
    } catch (err) {
      notify(err instanceof Error ? err.message : '重置密码失败', 'error');
    }
  };

  const handleRoleOverrideChange = async (member: AuthUser, value: string) => {
    const manualRoleOverride: ManualRoleOverride =
      value === 'admin' ? 'admin' : value === 'member' ? 'member' : null;
    try {
      await apiFetch(`/api/users/${member.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ manualRoleOverride }),
      });
      notify(`已更新【${member.displayName}】的权限策略`);
      await loadMembers();
      await refreshMeta();
    } catch (err) {
      notify(err instanceof Error ? err.message : '修改成员权限失败', 'error');
    }
  };

  const handleToggleActive = async (member: AuthUser) => {
    try {
      await apiFetch(`/api/users/${member.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !member.isActive }),
      });
      notify(
        !member.isActive
          ? `已恢复【${member.displayName}】的账号访问权限`
          : `已停用【${member.displayName}】的账号`,
        'info'
      );
      await loadMembers();
    } catch (err) {
      notify(err instanceof Error ? err.message : '操作失败', 'error');
    }
  };

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">
          认证配置、成员权限与全局流程开关
        </h1>
        <p className="text-sm text-slate-500 mt-0.5">
          直接在网页端配置 Keycloak OIDC 单点登录、管理验收与认领默认开关及工作室成员权限
        </p>
      </div>

      {/* Section 1: Keycloak OIDC Web Configuration */}
      <form
        onSubmit={handleSaveOidc}
        className="bg-white rounded-2xl border border-slate-200 shadow-xs p-6 space-y-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div className="flex items-center gap-2.5">
            <KeyRound className="w-5 h-5 text-indigo-600" />
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Keycloak OIDC 单点登录配置
              </h2>
              <p className="text-xs text-slate-500">
                无需修改服务器环境变量，直接在此网页填写保存即可开启成员 SSO 登录
              </p>
            </div>
          </div>

          <label className="inline-flex items-center gap-2.5 px-3.5 py-2 rounded-xl bg-indigo-50/80 border border-indigo-200 cursor-pointer">
            <input
              type="checkbox"
              checked={oidcForm.enabled}
              onChange={(e) =>
                setOidcForm((f) => ({ ...f, enabled: e.target.checked }))
              }
              className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500"
            />
            <span className="text-sm font-bold text-indigo-950">
              启用 Keycloak SSO 登录
            </span>
          </label>
        </div>

        {/* Callback URI helper */}
        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs font-semibold text-slate-700">
              Keycloak Client 回调地址 (Valid redirect URI)
            </div>
            <code className="text-xs text-indigo-700 font-mono break-all">
              {oidcForm.redirectUri || autoCallbackUrl}
            </code>
          </div>
          <button
            type="button"
            onClick={() => void handleCopyCallbackUrl()}
            className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-100 inline-flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <Copy className="w-3.5 h-3.5" />
            <span>复制回调地址</span>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="md:col-span-2">
            <label className="block text-sm font-medium text-slate-700 mb-1">
              Keycloak Realm Issuer URL
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={oidcForm.issuerUrl}
                onChange={(e) =>
                  setOidcForm((f) => ({ ...f, issuerUrl: e.target.value }))
                }
                placeholder="例如: https://auth.your-studio.com/realms/studio"
                className="flex-1 px-3.5 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              <button
                type="button"
                disabled={testingOidc}
                onClick={() => void handleTestOidcConnection()}
                className="px-4 py-2 rounded-xl border border-indigo-200 bg-indigo-50 text-indigo-700 text-xs font-semibold hover:bg-indigo-100 inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
              >
                <PlugZap className="w-4 h-4" />
                <span>{testingOidc ? '测试中...' : '测试连通性'}</span>
              </button>
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">
              Client ID
            </label>
            <input
              type="text"
              value={oidcForm.clientId}
              onChange={(e) =>
                setOidcForm((f) => ({ ...f, clientId: e.target.value }))
              }
              placeholder="例如: studio-task-panel"
              className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-sm font-medium text-slate-700">
                Client Secret (保密客户端密钥)
              </label>
              {oidcForm.hasClientSecret && !clearClientSecret && (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full">
                  <CheckCircle2 className="w-3 h-3" />
                  已保存密钥
                </span>
              )}
            </div>
            <input
              type="password"
              value={newClientSecret}
              disabled={clearClientSecret}
              onChange={(e) => setNewClientSecret(e.target.value)}
              placeholder={
                oidcForm.hasClientSecret
                  ? '留空则保留原密钥不变，输入新值则覆盖'
                  : '粘贴 Keycloak Client Credentials 密钥（Public 模式可留空）'
              }
              className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:bg-slate-100"
            />
            {oidcForm.hasClientSecret && (
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-500 mt-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={clearClientSecret}
                  onChange={(e) => setClearClientSecret(e.target.checked)}
                  className="rounded text-rose-600"
                />
                <span>清空已保存的 Client Secret（切换为 Public Client 时勾选）</span>
              </label>
            )}
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">
              管理员角色/组映射列表 (逗号分隔)
            </label>
            <input
              type="text"
              value={oidcForm.adminRoles}
              onChange={(e) =>
                setOidcForm((f) => ({ ...f, adminRoles: e.target.value }))
              }
              placeholder="admin,studio-admin"
              className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <p className="text-[11px] text-slate-400 mt-1">
              Keycloak Token 中包含任一角色或组名的成员将自动获得管理员权限
            </p>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">
              OIDC Scopes
            </label>
            <input
              type="text"
              value={oidcForm.scopes}
              onChange={(e) =>
                setOidcForm((f) => ({ ...f, scopes: e.target.value }))
              }
              placeholder="openid profile email roles"
              className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">
              登录页按钮显示文字
            </label>
            <input
              type="text"
              value={oidcForm.buttonText}
              onChange={(e) =>
                setOidcForm((f) => ({ ...f, buttonText: e.target.value }))
              }
              className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">
              自定义回调地址覆盖 (可选，一般留空即可)
            </label>
            <input
              type="text"
              value={oidcForm.redirectUri}
              onChange={(e) =>
                setOidcForm((f) => ({ ...f, redirectUri: e.target.value }))
              }
              placeholder={`留空自动采用 ${autoCallbackUrl}`}
              className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>
        </div>

        <div className="flex justify-end pt-1">
          <button
            type="submit"
            disabled={savingOidc}
            className="px-5 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 shadow-sm inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
          >
            <Save className="w-4 h-4" />
            <span>{savingOidc ? '保存中...' : '保存 Keycloak 配置'}</span>
          </button>
        </div>
      </form>

      {/* Section 2: Global Switches & Studio Info */}
      <form
        onSubmit={handleSaveSettings}
        className="bg-white rounded-2xl border border-slate-200 shadow-xs p-6 space-y-6"
      >
        <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
          <Sliders className="w-5 h-5 text-indigo-600" />
          <h2 className="text-base font-bold text-slate-900">工作室信息与全局流程开关</h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">
              工作室面板名称
            </label>
            <input
              type="text"
              required
              value={form.studio_name}
              onChange={(e) => setForm((f) => ({ ...f, studio_name: e.target.value }))}
              className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">
              大厅顶部公告栏
            </label>
            <input
              type="text"
              value={form.studio_announcement}
              onChange={(e) =>
                setForm((f) => ({ ...f, studio_announcement: e.target.value }))
              }
              placeholder="留空则不显示顶部公告横幅"
              className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <label className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={form.default_require_review}
              onChange={(e) =>
                setForm((f) => ({ ...f, default_require_review: e.target.checked }))
              }
              className="mt-1 w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500"
            />
            <div>
              <div className="text-sm font-bold text-slate-900">
                默认开启「任务完成验收」
              </div>
              <p className="text-xs text-slate-500 mt-1">
                新建任务默认是否需要管理员验收（每个任务在发布或管理列表中仍可单独开启/关闭）
              </p>
            </div>
          </label>

          <label className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={form.default_require_claim_approval}
              onChange={(e) =>
                setForm((f) => ({
                  ...f,
                  default_require_claim_approval: e.target.checked,
                }))
              }
              className="mt-1 w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500"
            />
            <div>
              <div className="text-sm font-bold text-slate-900">
                默认开启「认领需审批」
              </div>
              <p className="text-xs text-slate-500 mt-1">
                关闭时成员点击认领立即开始；开启时成员认领需管理员先批准
              </p>
            </div>
          </label>

          <label className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={form.show_member_subsidy_publicly}
              onChange={(e) =>
                setForm((f) => ({
                  ...f,
                  show_member_subsidy_publicly: e.target.checked,
                }))
              }
              className="mt-1 w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500"
            />
            <div>
              <div className="text-sm font-bold text-slate-900">
                公开针对成员的个人补助
              </div>
              <p className="text-xs text-slate-500 mt-1">
                默认关闭（仅管理员和成员本人可见个人额外补助）；开启后全员透明可见
              </p>
            </div>
          </label>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={savingSettings}
            className="px-5 py-2.5 rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 shadow-sm inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
          >
            <Save className="w-4 h-4" />
            <span>{savingSettings ? '保存中...' : '保存全局流程设置'}</span>
          </button>
        </div>
      </form>

      {/* Section 3: Hybrid Keycloak + Local Password Member Management */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Users className="w-5 h-5 text-indigo-600" />
            <div>
              <h2 className="text-base font-bold text-slate-900">
                工作室成员列表与混合权限控制
              </h2>
              <p className="text-xs text-slate-500">
                同时管理 Keycloak SSO 登录成员与本地账号密码成员，支持手动提权与重置密码
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowCreateUser((v) => !v)}
            className="px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <UserPlus className="w-3.5 h-3.5" />
            <span>新增本地账号成员</span>
          </button>
        </div>

        {showCreateUser && (
          <form
            onSubmit={handleCreateLocalUser}
            className="p-5 bg-slate-50 border-b border-slate-200 space-y-3"
          >
            <div className="text-xs font-bold text-slate-800">
              创建本地账号密码成员（未通过 Keycloak 的成员可直接用此账号密码登录）
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <input
                type="text"
                required
                value={newUsername}
                onChange={(e) => setNewUsername(e.target.value)}
                placeholder="登录账号 (如: zhangsan)"
                className="px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
              />
              <input
                type="text"
                required
                value={newDisplayName}
                onChange={(e) => setNewDisplayName(e.target.value)}
                placeholder="成员姓名 (如: 张三)"
                className="px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
              />
              <input
                type="email"
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                placeholder="邮箱 (可选)"
                className="px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
              />
              <input
                type="password"
                required
                minLength={6}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="初始密码 (至少 6 位)"
                className="px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newIsAdmin}
                    onChange={(e) => setNewIsAdmin(e.target.checked)}
                    className="rounded text-indigo-600"
                  />
                  <span>设为管理员</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newMustChange}
                    onChange={(e) => setNewMustChange(e.target.checked)}
                    className="rounded text-indigo-600"
                  />
                  <span>首次登录强制修改密码</span>
                </label>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowCreateUser(false)}
                  className="px-3 py-1.5 rounded-lg text-xs text-slate-600 hover:bg-slate-200/60 cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={creatingUser}
                  className="px-4 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 cursor-pointer"
                >
                  {creatingUser ? '创建中...' : '确认创建'}
                </button>
              </div>
            </div>
          </form>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-500">
                <th className="py-3 px-4">成员信息</th>
                <th className="py-3 px-4">认证来源 / OIDC 角色</th>
                <th className="py-3 px-4">当前生效身份</th>
                <th className="py-3 px-4">混合权限策略覆盖</th>
                <th className="py-3 px-4">最近登录</th>
                <th className="py-3 px-4 text-right">密码与状态</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loadingMembers ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-xs text-slate-400">
                    正在加载成员列表...
                  </td>
                </tr>
              ) : (
                members.map((m) => (
                  <tr key={m.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4">
                      <div className="font-bold text-slate-900">
                        {m.displayName}
                        {m.id === currentUser?.id && (
                          <span className="ml-1.5 text-[11px] text-indigo-600 font-normal">
                            (当前账号)
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-400">
                        @{m.username} {m.email ? `· ${m.email}` : ''}
                      </div>
                    </td>

                    <td className="py-3 px-4">
                      <div className="flex flex-wrap items-center gap-1">
                        {m.hasPassword && (
                          <span className="px-2 py-0.5 text-[11px] rounded bg-amber-50 text-amber-800 border border-amber-200">
                            本地密码{m.mustChangeCredentials ? '(待改密)' : ''}
                          </span>
                        )}
                        {!m.oidcSub.startsWith('local:') && (
                          <span className="px-2 py-0.5 text-[11px] rounded bg-indigo-50 text-indigo-700">
                            Keycloak SSO
                          </span>
                        )}
                        {m.oidcRoles.map((role) => (
                          <span
                            key={role}
                            className="px-2 py-0.5 text-[11px] rounded bg-slate-100 text-slate-700 font-mono"
                          >
                            {role}
                          </span>
                        ))}
                      </div>
                    </td>

                    <td className="py-3 px-4">
                      {m.isAdmin ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200">
                          <ShieldCheck className="w-3.5 h-3.5" />
                          管理员
                        </span>
                      ) : (
                        <span className="px-2.5 py-0.5 rounded-full text-xs font-medium bg-slate-100 text-slate-600">
                          普通成员
                        </span>
                      )}
                    </td>

                    <td className="py-3 px-4">
                      <select
                        value={m.manualRoleOverride ?? 'oidc'}
                        disabled={m.id === currentUser?.id}
                        onChange={(e) => void handleRoleOverrideChange(m, e.target.value)}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white disabled:opacity-50"
                      >
                        <option value="oidc">
                          跟随 Keycloak ({m.oidcIsAdmin ? '管理员' : '普通成员'})
                        </option>
                        <option value="admin">手动指定为管理员</option>
                        <option value="member">强制设为普通成员</option>
                      </select>
                    </td>

                    <td className="py-3 px-4 text-xs text-slate-500">
                      {formatDateTime(m.lastLoginAt)}
                    </td>

                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleResetMemberPassword(m)}
                          className="px-2.5 py-1 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                        >
                          重置密码
                        </button>
                        <button
                          type="button"
                          disabled={m.id === currentUser?.id}
                          onClick={() => void handleToggleActive(m)}
                          className={`px-2.5 py-1 rounded-lg text-xs font-semibold cursor-pointer disabled:opacity-40 ${
                            m.isActive
                              ? 'bg-emerald-50 text-emerald-700 hover:bg-rose-50 hover:text-rose-700'
                              : 'bg-rose-100 text-rose-800 hover:bg-emerald-50 hover:text-emerald-700'
                          }`}
                        >
                          {m.isActive ? '启用中' : '已停用'}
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
    </div>
  );
}
