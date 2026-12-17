import type { MemberSubsidyMode } from './subsidy';

export type TaskPriority = 'low' | 'medium' | 'high' | 'urgent';
export type TaskStatus = 'draft' | 'open' | 'in_progress' | 'completed' | 'archived';
export type AssignType = 'self_claim' | 'admin_assign';
export type AssignmentStatus =
  | 'pending_claim'
  | 'in_progress'
  | 'submitted'
  | 'revision_needed'
  | 'completed'
  | 'cancelled';
export type SettlementStatus = 'pending' | 'settled' | 'waived';
export type ManualRoleOverride = 'admin' | 'member' | null;

export interface SystemSettingsShape {
  studio_name: string;
  studio_announcement: string;
  default_require_review: boolean;
  default_require_claim_approval: boolean;
  show_member_subsidy_publicly: boolean;
}

export const DEFAULT_SYSTEM_SETTINGS: SystemSettingsShape = {
  studio_name: '工作室任务与补助中心',
  studio_announcement: '欢迎来到工作室任务面板！可自主认领开放任务，完成后按规则自动核算任务基础补助与个人补助。',
  default_require_review: true,
  default_require_claim_approval: false,
  show_member_subsidy_publicly: false,
};

export interface AuthUser {
  id: string;
  oidcSub: string;
  username: string;
  displayName: string;
  email: string | null;
  avatarUrl: string | null;
  oidcRoles: string[];
  oidcIsAdmin: boolean;
  manualRoleOverride: ManualRoleOverride;
  isAdmin: boolean;
  isActive: boolean;
  hasPassword: boolean;
  mustChangeCredentials: boolean;
  createdAt: number;
  lastLoginAt: number;
}

export interface PublicOidcStatus {
  enabled: boolean;
  buttonText: string;
}

export interface AdminOidcConfigView {
  enabled: boolean;
  buttonText: string;
  issuerUrl: string;
  clientId: string;
  hasClientSecret: boolean;
  redirectUri: string;
  scopes: string;
  adminRoles: string;
}

export interface PublicAppMeta {
  user: AuthUser | null;
  settings: SystemSettingsShape;
  oidc: PublicOidcStatus;
  devAuthEnabled: boolean;
}

export interface AssignmentView {
  id: string;
  taskId: string;
  userId: string;
  username: string;
  displayName: string;
  email: string | null;
  avatarUrl: string | null;
  assignType: AssignType;
  status: AssignmentStatus;
  /** 若当前访问者无权查看他人个人补助，则以下三项为 null */
  memberSubsidyMode: MemberSubsidyMode | null;
  memberSubsidyCents: number | null;
  memberSubsidyNote: string | null;
  effectiveSubsidyCents: number | null;
  submissionNote: string;
  reviewNote: string;
  reviewedBy: string | null;
  reviewedAt: number | null;
  settlementStatus: SettlementStatus;
  settledAt: number | null;
  claimedAt: number;
  completedAt: number | null;
  updatedAt: number;
}

export interface TaskSummary {
  id: string;
  title: string;
  description: string;
  category: string;
  priority: TaskPriority;
  status: TaskStatus;
  allowSelfClaim: boolean;
  maxAssignees: number | null;
  activeAssigneeCount: number;
  completedAssigneeCount: number;
  pendingReviewCount: number;
  baseSubsidyCents: number;
  requireReview: boolean;
  requireClaimApproval: boolean;
  dueDate: number | null;
  createdBy: string | null;
  creatorName: string | null;
  createdAt: number;
  updatedAt: number;
  myAssignment: AssignmentView | null;
}

export interface TaskDetail extends TaskSummary {
  assignments: AssignmentView[];
}

export interface MySubsidyRecord {
  assignmentId: string;
  taskId: string;
  taskTitle: string;
  taskCategory: string;
  taskRequireReview: boolean;
  assignmentStatus: AssignmentStatus;
  baseSubsidyCents: number;
  memberSubsidyMode: MemberSubsidyMode;
  memberSubsidyCents: number;
  memberSubsidyNote: string;
  effectiveSubsidyCents: number;
  settlementStatus: SettlementStatus;
  claimedAt: number;
  completedAt: number | null;
  settledAt: number | null;
  submissionNote: string;
  reviewNote: string;
}

export interface MySubsidyOverview {
  inProgressEstimatedCents: number;
  pendingSettlementCents: number;
  settledTotalCents: number;
  records: MySubsidyRecord[];
}

export interface AdminLedgerRecord extends MySubsidyRecord {
  userId: string;
  username: string;
  displayName: string;
  email: string | null;
}

export interface AdminMemberSubsidySummary {
  userId: string;
  username: string;
  displayName: string;
  email: string | null;
  completedTaskCount: number;
  pendingSettlementCents: number;
  settledTotalCents: number;
}
