/** ORCID 校验位（ISO/IEC 7064:2003 MOD 11-2）。 */
export function validateOrcid(input: string): boolean {
  if (typeof input !== 'string') return false;
  if (!/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/.test(input)) return false;
  const d = input.replaceAll('-', '');
  let total = 0;
  for (let i = 0; i < 15; i++) total = (total + Number(d[i])) * 2;
  const check = (12 - (total % 11)) % 11;
  return d[15] === (check === 10 ? 'X' : String(check));
}

export function normalizeOrcid(input: string): string | null {
  if (typeof input !== 'string') return null;
  const trimmed = input.trim();
  const m = trimmed.match(/(\d{4}-\d{4}-\d{4}-\d{3}[\dX])$/);
  return m && validateOrcid(m[1]) ? m[1] : null;
}
