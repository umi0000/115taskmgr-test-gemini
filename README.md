# 工作室任务分配与补助管理面板 (Studio Task & Subsidy Panel)

基于 **Cloudflare Workers + Cloudflare D1 + Keycloak OIDC** 的轻量全栈任务管理与双层补助核算平台。采用单一 Cloudflare Worker 同时托管 React 静态前端（Workers Static Assets）与 Hono `/api/*` 接口，免运维、零跨域。

## 核心特性

1. **Keycloak OIDC SSO 与混合管理员权限**
   - 标准 **Authorization Code + PKCE (`S256`)** 登录，基于 Web Crypto API 校验 Keycloak JWKS `id_token` 签名（支持 `RS256` / `ES256`）。
   - 自动解析 `realm_access.roles`、`resource_access[<client_id>].roles` 与 `groups` 用户组路径。
   - **混合权限控制**：优先跟随 Keycloak OIDC 角色判定管理员，同时支持在后台「成员与流程开关」页面手动提升管理员、强制设为普通成员或配置初始管理员邮箱兜底。
2. **多人分配与自主认领**
   - 管理员可增删查改任务、直接指派一人或多人执行；也可开放任务大厅由成员自主认领。
   - 支持配置参与人数上限 (`max_assignees`)，采用 D1 单条原子条件 SQL 防止并发超额认领。
3. **两级可自定义流程开关（全局默认 + 单任务独立覆盖）**
   - **任务完成验收开关 (`require_review`)**：
     - **开启验收**：成员提交成果 → `待验收` → 管理员通过（或退回补充修改）→ `已完成` 并计入待结算补助。
     - **关闭验收（免验收直通）**：成员点击完成 → 直接变为 `已完成` 并自动计入待结算补助；若管理员在任务进行中动态关闭验收开关，已有待验收提交也将自动放行完成。
   - **认领审批开关 (`require_claim_approval`)**：可自定义自主认领是否需要管理员审批。
4. **双层补助模型与结算台账**
   - **任务基础补助 (`base_subsidy_cents`)**：任务设定的标准人均基础补助。
   - **针对成员的个人补助 (`member_subsidy_cents`)**：支持在指派、执行中或验收通过时，针对特定成员单独设置**基础叠加 (`addon`，正数奖励/负数扣减)** 或 **独立覆盖金额 (`override`)**。
   - 默认保护个人额外补助隐私（仅管理员与成员本人可见，可在系统设置中切换为全员公开）。
   - 支持成员个人账单总览、管理员按成员/月份筛选、批量标记已结算及导出 Excel 兼容的 UTF-8 BOM CSV 财务报表。

---

## 本地开发与体验

```bash
# 1. 安装依赖
pnpm install

# 2. 初始化本地 Cloudflare D1 SQLite 数据库表结构
pnpm db:migrate:local

# 3. 复制本地开发密钥配置（默认开启 DEV_AUTH_BYPASS=true 方便免 Keycloak 快捷切换管理员/成员测试）
cp .dev.vars.example .dev.vars

# 4. 启动本地全栈开发服务 (Vite 前端 http://localhost:5173 + Wrangler Worker http://127.0.0.1:8787)
pnpm dev
```

常用校验与测试命令：

```bash
pnpm typecheck   # TypeScript 类型检查
pnpm test        # 运行 Vitest 领域逻辑与真实 Miniflare D1 全链路集成测试
pnpm build       # 构建生产环境前端静态资源至 dist/client
pnpm preview     # 单 Worker 生产模式本地预览 (http://localhost:8787)
```

---

## Keycloak OIDC 配置指南

1. 登录 Keycloak 管理控制台，进入目标 Realm（例如 `studio`）。
2. 进入 **Clients** → **Create client**：
   - **Client type**: `OpenID Connect`
   - **Client ID**: `studio-task-panel`
   - **Client authentication**: 开启 `On`（Confidential 模式，保存后在 **Credentials** 标签页获取 `Client Secret`）。
   - **Standard flow**: 勾选开启（Authorization Code Flow），并确保 PKCE 可正常使用。
3. 配置回调地址：
   - **Valid redirect URIs**: `https://<你的面板域名>/api/auth/callback`（本地联调可加 `http://localhost:5173/api/auth/callback`）
   - **Valid post logout redirect URIs**: `https://<你的面板域名>/*`
   - **Web origins**: `https://<你的面板域名>`
4. 配置管理员角色映射：
   - 在 Realm Roles（或 Client Roles / Groups）中创建 `studio-admin`（或 `admin`）角色并分配给工作室管理员。
   - 确认 **Client scopes** → `roles`（或自定义 Group Mapper）已将角色/组写入 `id_token`、`access_token` 或 `userinfo`。

---

## Cloudflare 网页端连接 GitHub 一键部署（推荐）

项目已针对 **Cloudflare Dashboard Git 自动构建** 做好了全套适配（`wrangler.jsonc` 内置了前端自动构建命令、`keep_vars: true` 环境变量防覆盖保护、D1 自动绑定以及首次访问自动幂等建表）：

1. **推送到 GitHub**：直接将本目录推送至你的 GitHub 仓库（`.gitignore` 已排除本地 `.dev.vars`，不会泄露本地调试开关）。
2. **在 Cloudflare 网页导入仓库**：
   - 进入 Cloudflare Dashboard → **Workers & Pages** → 点击 **Create** → 选择 **Workers** 标签页下的 **Import a repository**（连接 GitHub 并选中该仓库）。
   - **Build command（构建命令）**：可留空（`wrangler.jsonc` 已内置 `npm run build`）或填 `pnpm run build`
   - **Deploy command（部署命令）**：保持默认的 `npx wrangler deploy`
   - 点击 **Save and Deploy**，Cloudflare 会自动构建前端、自动创建并绑定名为 `studio-task-db` 的 D1 数据库（首次打开网页时会自动初始化全部数据表，无需手动执行 SQL）。
3. **初始化管理员与网页端配置 Keycloak（零环境变量部署）**：
   - 打开部署好的面板域名，使用初始默认账号 `admin`、默认密码 `admin` 登录。
   - 系统会自动强制要求设置**新的管理员账号名与新密码**（旧的默认 `admin` 账号随即永久失效）。
   - 进入左侧管理员控制台 → **「认证与流程开关」**，直接在网页表单中填写你的 Keycloak Realm Issuer URL、Client ID 与 Client Secret，点击 **「测试连通性」** 与 **「保存 Keycloak 配置」** 即可实时开启 SSO 单点登录（无需去 Cloudflare 后台手动配环境变量）。
   - 复制页面上自动生成的回调地址（`https://<你的域名>/api/auth/callback`），填入 Keycloak Client 的 **Valid redirect URIs** 即可！

---

## 本地命令行 (CLI) 部署方式（备选）

### 1. 创建生产环境 D1 数据库

```bash
npx wrangler d1 create studio-task-db
```

将终端输出的 `database_id` 填入 `wrangler.jsonc` 的 `d1_databases[0].database_id`，并修改 `wrangler.jsonc` 中的 `vars`：

```jsonc
"vars": {
  "OIDC_ISSUER_URL": "https://keycloak.your-studio.com/realms/studio",
  "OIDC_CLIENT_ID": "studio-task-panel",
  "OIDC_REDIRECT_URI": "https://tasks.your-studio.com/api/auth/callback",
  "OIDC_SCOPES": "openid profile email roles",
  "OIDC_ADMIN_ROLES": "admin,studio-admin",
  "INITIAL_ADMIN_EMAILS": "lead@your-studio.com"
}
```

### 2. 执行远程 D1 数据库迁移

```bash
pnpm db:migrate:remote
```

### 3. 配置敏感密钥 (Secrets)

> 生产环境切勿设置 `DEV_AUTH_BYPASS=true`，保持未设置状态即可彻底关闭调试登录接口。

```bash
npx wrangler secret put OIDC_CLIENT_SECRET
npx wrangler secret put SESSION_SECRET
```

### 4. 一键构建并部署至 Cloudflare Workers

```bash
pnpm deploy
```
