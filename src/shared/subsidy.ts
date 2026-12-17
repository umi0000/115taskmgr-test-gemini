export type MemberSubsidyMode = 'addon' | 'override';

/**
 * 计算成员在某项任务中的最终应发补助（单位：分）
 * - addon (默认叠加模式): 任务基础补助 + 成员个人补助（支持正数奖励或负数扣减，最低为 0）
 * - override (独立覆盖模式): 直接采用为该成员单独核定的补助金额（最低为 0）
 */
export function computeEffectiveSubsidyCents(
  baseSubsidyCents: number,
  memberSubsidyCents: number,
  mode: MemberSubsidyMode = 'addon'
): number {
  const safeBase = Number.isFinite(baseSubsidyCents) ? Math.trunc(baseSubsidyCents) : 0;
  const safeMember = Number.isFinite(memberSubsidyCents) ? Math.trunc(memberSubsidyCents) : 0;

  if (mode === 'override') {
    return Math.max(0, safeMember);
  }
  return Math.max(0, safeBase + safeMember);
}

/**
 * 将整数“分”格式化为两位小数的“元”字符串，如 15050 -> "150.50", -2000 -> "-20.00"
 */
export function centsToYuanString(cents: number): string {
  const safe = Number.isFinite(cents) ? Math.trunc(cents) : 0;
  const sign = safe < 0 ? '-' : '';
  const abs = Math.abs(safe);
  const yuan = Math.floor(abs / 100);
  const remainder = abs % 100;
  return `${sign}${yuan}.${String(remainder).padStart(2, '0')}`;
}

/**
 * 格式化带人民币符号的金额字符串，如 15000 -> "¥150.00"
 */
export function formatCurrency(cents: number): string {
  const safe = Number.isFinite(cents) ? Math.trunc(cents) : 0;
  if (safe < 0) {
    return `-¥${centsToYuanString(Math.abs(safe))}`;
  }
  return `¥${centsToYuanString(safe)}`;
}

/**
 * 将用户输入的“元”转换为整数“分”（支持负数用于 addon 扣减），非法输入抛出错误
 */
export function yuanInputToCents(input: string | number, allowNegative = false): number {
  const raw = typeof input === 'number' ? String(input) : input.trim();
  if (!raw) return 0;

  const pattern = allowNegative ? /^-?\d+(\.\d{1,2})?$/ : /^\d+(\.\d{1,2})?$/;
  if (!pattern.test(raw)) {
    throw new Error(`金额格式无效: ${raw}（最多保留两位小数${allowNegative ? '' : '且不能为负数'}）`);
  }

  const isNeg = raw.startsWith('-');
  const clean = isNeg ? raw.slice(1) : raw;
  const [intPart, decPart = ''] = clean.split('.');
  const cents = Number(intPart) * 100 + Number(decPart.padEnd(2, '0'));
  return isNeg ? -cents : cents;
}
