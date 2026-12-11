// Token Radar v35 — the odds stage.
//
// Two steps, in this order: a base logistic on TVL, age and two flags, then a category prior that
// adds one shift per large category to the logit. lib/prior.ts holds the maths and the measurement;
// this module is the seam the board and the page both use, so there is one odds vector and no second
// copy of the model to disagree with it.

import { fitPrior, type PriorFit } from './prior.ts';
import type { Snap } from './spec.ts';

/** The bar the odds stage has to clear: predicting the field's base rate and nothing else. */
export const CONSTANT_BRIER = 0.247617;

/** Six listing-date blocks, oldest first: the value curve's walk-forward folds and its evidence. */
export function walkBlocks(s: Snap): number[] {
  const idx = s.protocols.map((_, i) => i);
  idx.sort((a, b) => {
    const la = s.protocols[a]!.listed_at ? Date.parse(s.protocols[a]!.listed_at!) : Infinity;
    const lb = s.protocols[b]!.listed_at ? Date.parse(s.protocols[b]!.listed_at!) : Infinity;
    if (la !== lb) return la - lb;
    return s.protocols[a]!.slug.localeCompare(s.protocols[b]!.slug);
  });
  const blk = new Array(s.protocols.length).fill(0);
  idx.forEach((r, k) => { blk[r] = Math.min(5, Math.floor((k * 6) / s.protocols.length)); });
  return blk;
}

export interface OddsStage {
  fit: PriorFit;
  /** Prior odds (base × category prior) by slug, the number the board ranks on. */
  oddsOf: (slug: string) => number;
  /** Base odds, without the prior, by slug. */
  baseOf: (slug: string) => number;
  /** The logit shift the prior adds for a category, or 0 when the category is not in the top five. */
  shiftOf: (category: string) => number;
}

export function oddsStage(s: Snap): OddsStage {
  const fit = fitPrior(s);
  const prior = new Map<string, number>();
  const base = new Map<string, number>();
  s.protocols.forEach((p, i) => {
    prior.set(p.slug, fit.odds[i]!);
    base.set(p.slug, fit.base_odds[i]!);
  });
  const shifts = new Map(fit.shifts.map((r) => [r.category, r.shift]));
  return {
    fit,
    oddsOf: (slug) => prior.get(slug) ?? 0,
    baseOf: (slug) => base.get(slug) ?? 0,
    shiftOf: (category) => shifts.get(category) ?? 0,
  };
}
