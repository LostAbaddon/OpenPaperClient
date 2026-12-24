import { addHours } from './util';

export interface AnchorInputs {
  /** 声明的 published_at */
  D: string | null;
  /** 引入条目的提交的 committer date */
  G: string | null;
  /** 聚合器首次看到该条目的时刻 */
  F: string | null;
  /** 上一次的 anchor（只降不升） */
  anchorPrev?: string | null;
}

function minOf(values: (string | null | undefined)[]): string | null {
  let min: string | null = null;
  for (const v of values) {
    if (!v) continue;
    if (min === null || v < min) min = v;
  }
  return min;
}

/** anchor(e) = min(D, G, F, anchor_prev)，只降不升。D/G/F 全缺时返回 anchorPrev 或 null。 */
export function computeAnchor(input: AnchorInputs): string | null {
  return minOf([input.D, input.G, input.F, input.anchorPrev ?? null]);
}

export interface AnchorFlagInputs extends AnchorInputs {
  firstObservation: boolean;
  prevD?: string | null;
}

/**
 * 异常标记（协议 §9.3）：
 * forward_dated / declared_before_history / date_unverified / time_revised。
 * batch_time_revision 与 history_rewritten 由仓库级逻辑给出。
 */
export function anchorFlags(input: AnchorFlagInputs): string[] {
  const flags: string[] = [];
  const { D, G, F } = input;
  const minGF = minOf([G, F]);
  if (D && minGF) {
    if (D > addHours(minGF, 24)) flags.push('forward_dated');
    if (addHours(D, 24) < minGF) flags.push('declared_before_history');
    if (input.firstObservation && D >= minGF && D <= addHours(minGF, 24)) flags.push('date_unverified');
  }
  if (input.prevD != null && D != null && input.prevD !== D) flags.push('time_revised');
  return flags;
}
