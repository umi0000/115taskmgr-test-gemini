export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(path, {
    ...options,
    headers,
    credentials: 'same-origin',
  });

  if (!res.ok) {
    let errMsg = `请求失败 (${res.status})`;
    try {
      const data = (await res.json()) as { error?: string };
      if (data?.error) errMsg = data.error;
    } catch {
      // ignore non-json body
    }
    throw new ApiError(errMsg, res.status);
  }

  return (await res.json()) as T;
}

export function formatDateTime(ts: number | null | undefined): string {
  if (!ts) return '—';
  return new Date(ts).toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatDateOnly(ts: number | null | undefined): string {
  if (!ts) return '无截止日期';
  return new Date(ts).toLocaleDateString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
}

export const PRIORITY_META = {
  low: { label: '低优先级', badge: 'bg-slate-100 text-slate-700 border-slate-200' },
  medium: { label: '普通', badge: 'bg-blue-50 text-blue-700 border-blue-200' },
  high: { label: '高优先级', badge: 'bg-amber-50 text-amber-700 border-amber-200' },
  urgent: { label: '紧急', badge: 'bg-rose-50 text-rose-700 border-rose-200' },
} as const;

export const TASK_STATUS_META = {
  draft: { label: '草稿', badge: 'bg-slate-100 text-slate-600' },
  open: { label: '开放认领', badge: 'bg-emerald-50 text-emerald-700' },
  in_progress: { label: '进行中', badge: 'bg-indigo-50 text-indigo-700' },
  completed: { label: '已结项', badge: 'bg-teal-50 text-teal-700' },
  archived: { label: '已归档', badge: 'bg-slate-200 text-slate-600' },
} as const;

export const ASSIGNMENT_STATUS_META = {
  pending_claim: { label: '认领待审批', badge: 'bg-amber-50 text-amber-700 border-amber-200' },
  in_progress: { label: '进行中', badge: 'bg-blue-50 text-blue-700 border-blue-200' },
  submitted: { label: '待管理员验收', badge: 'bg-purple-50 text-purple-700 border-purple-200' },
  revision_needed: { label: '需补充修改', badge: 'bg-rose-50 text-rose-700 border-rose-200' },
  completed: { label: '已完成', badge: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  cancelled: { label: '已取消', badge: 'bg-slate-100 text-slate-500 border-slate-200' },
} as const;
