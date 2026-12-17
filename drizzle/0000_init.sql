-- Cloudflare D1 Initial Schema Migration for Studio Task & Subsidy Panel

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY NOT NULL,
  oidc_sub TEXT NOT NULL,
  username TEXT NOT NULL,
  display_name TEXT NOT NULL,
  email TEXT,
  avatar_url TEXT,
  password_hash TEXT,
  must_change_credentials INTEGER NOT NULL DEFAULT 0,
  oidc_roles_json TEXT NOT NULL DEFAULT '[]',
  oidc_is_admin INTEGER NOT NULL DEFAULT 0,
  manual_role_override TEXT,
  is_admin INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  last_login_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_oidc_sub ON users (oidc_sub);
CREATE INDEX IF NOT EXISTS idx_users_username ON users (username);
CREATE INDEX IF NOT EXISTS idx_users_email ON users (email);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions (user_id);

CREATE TABLE IF NOT EXISTS system_settings (
  key TEXT PRIMARY KEY NOT NULL,
  value_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  updated_by TEXT
);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '常规',
  priority TEXT NOT NULL DEFAULT 'medium',
  status TEXT NOT NULL DEFAULT 'open',
  allow_self_claim INTEGER NOT NULL DEFAULT 1,
  max_assignees INTEGER,
  base_subsidy_cents INTEGER NOT NULL DEFAULT 0,
  require_review INTEGER NOT NULL DEFAULT 1,
  require_claim_approval INTEGER NOT NULL DEFAULT 0,
  due_date INTEGER,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tasks_status_created ON tasks (status, created_at);
CREATE INDEX IF NOT EXISTS idx_tasks_category ON tasks (category);

CREATE TABLE IF NOT EXISTS task_assignments (
  id TEXT PRIMARY KEY NOT NULL,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  assign_type TEXT NOT NULL,
  status TEXT NOT NULL,
  member_subsidy_mode TEXT NOT NULL DEFAULT 'addon',
  member_subsidy_cents INTEGER NOT NULL DEFAULT 0,
  member_subsidy_note TEXT NOT NULL DEFAULT '',
  effective_subsidy_cents INTEGER NOT NULL DEFAULT 0,
  submission_note TEXT NOT NULL DEFAULT '',
  review_note TEXT NOT NULL DEFAULT '',
  reviewed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at INTEGER,
  settlement_status TEXT NOT NULL DEFAULT 'pending',
  settled_at INTEGER,
  settled_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  claimed_at INTEGER NOT NULL,
  completed_at INTEGER,
  updated_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_assignments_task_user ON task_assignments (task_id, user_id);
CREATE INDEX IF NOT EXISTS idx_assignments_user_status ON task_assignments (user_id, status);
CREATE INDEX IF NOT EXISTS idx_assignments_status ON task_assignments (status);
CREATE INDEX IF NOT EXISTS idx_assignments_settlement ON task_assignments (settlement_status, status);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY NOT NULL,
  actor_id TEXT,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  action TEXT NOT NULL,
  detail_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_logs (entity_type, entity_id);

-- Default Studio Settings
INSERT OR IGNORE INTO system_settings (key, value_json, updated_at) VALUES
  ('studio_name', '"工作室任务与补助中心"', 1740787200000),
  ('studio_announcement', '"欢迎来到工作室任务面板！可自主认领开放任务，完成后按规则自动核算任务基础补助与个人补助。"', 1740787200000),
  ('default_require_review', 'true', 1740787200000),
  ('default_require_claim_approval', 'false', 1740787200000),
  ('show_member_subsidy_publicly', 'false', 1740787200000);
