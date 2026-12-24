/**
 * 用户名规则（网页后台账号与四端本机档案共用一套）：
 * - 先去首尾空白并做 NFKC 规范化；
 * - 长度 2–32 个字符（按 Unicode 码位计）；
 * - 首字符是字母或数字，其余可为字母、数字、`_`、`-`、`.`；
 * - 显示保留原大小写，唯一性比较用小写形式（`norm`）。
 */
const USERNAME_RE = /^[\p{L}\p{N}][\p{L}\p{N}_.-]*$/u;

export interface ParsedUsername {
  /** 规范化后、保留大小写的显示形式 */
  username: string;
  /** 唯一性与登录查找用的比较键（小写） */
  norm: string;
}

export function parseUsername(input: unknown): ParsedUsername | null {
  if (typeof input !== 'string') return null;
  const username = input.trim().normalize('NFKC');
  const len = [...username].length;
  if (len < 2 || len > 32) return null;
  if (!USERNAME_RE.test(username)) return null;
  return { username, norm: username.toLowerCase() };
}
