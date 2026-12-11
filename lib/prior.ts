// Token Radar v35 — the category prior and its honest measurement.
//
// The odds stage is two pieces, in this order:
//
//   1. a base logistic on four standardised columns — ln TVL, ln age, an undated flag, a watchlist
//      flag — fitted with ridge 1 on the training rows;
//   2. a category prior: one additive shift on the logit for each of the five largest categories,
//      fitted on the same training rows with ridge 1. Every other category gets a shift of zero.
//
// So for every protocol the prior is one multiplication and nothing else:
//
//   odds_with_prior = odds_base × exp(shift[category])
//
// That identity is what the dashboard recomputes row by row. The prior enters the odds stage only;
// the value curve in lib/value.ts never sees it.
//
// Everything below is measured, not asserted: 30 random 70/30 splits for the headline, the same
// splits for a placebo, growth and chain-count terms, 20 splits with CEX rows removed, an era split
// that moves backwards in time, the logit shifts themselves and the rank movement they cause.

import { auc, brier, logistic, lcg, sig } from './stat.ts';
import { AGE_UNKNOWN, ageDays, asOfMs, type Proto, type Snap } from './spec.ts';

export const PRIOR_TOP = 5;
export const PRIOR_L2 = 1;
export const SPLITS = 30;
export const CEX_SPLITS = 20;
export const SEED = 20261114;

export interface ShiftRow {
  category: string;
  n_all: number;
  n_pre: number;
  shift: number;
  multiple: number;
  mean_dp: number;
}

export interface TestRow {
  name: string;
  base_brier: number;
  term_brier: number;
  delta: number;
  se: number;
  wins: number;
  n: number;
  base_auc: number;
  term_auc: number;
}

export interface PriorFit {
  top: string[];
  base_beta: number[];
  base_mu: number[];
  base_sd: number[];
  shifts: ShiftRow[];
  base_odds: number[];
  odds: number[];
  counts: { n: number; pos: number; pre: number; undated: number; undated_brier: number };
  constant_brier: number;
  splits: TestRow;
  placebo: TestRow;
  growth: TestRow;
  chain: TestRow;
  cex: TestRow;
  era_old_auc: number;
  era_old_prior_auc: number;
  era_old_n: number;
  era_new_auc: number;
  era_new_prior_auc: number;
  era_new_n: number;
  rank_spearman: number;
  rank_overlap: number;
  rank_n: number;
  sens: { shipped_brier: number; wide_brier: number; wide_k: number; n: number };
}

const plain = (p: Proto, watch: Set<string>, at: number): number[] => {
  const age = ageDays(p, at);
  return [Math.log(p.tvl_usd + 1), Math.log((age ?? AGE_UNKNOWN) + 1), age === null ? 1 : 0, watch.has(p.slug) ? 1 : 0];
};

/** Standardise the four base columns on the training rows; the intercept is column 0. */
function standardise(X: number[][]): { mu: number[]; sd: number[]; Z: number[][] } {
  const d = X[0]!.length;
  const mu = new Array(d).fill(0);
  const sd = new Array(d).fill(1);
  for (let j = 0; j < d; j++) {
    for (const x of X) mu[j]! += x[j]!;
    mu[j]! /= X.length;
    for (const x of X) sd[j]! += (x[j]! - mu[j]!) ** 2;
    sd[j] = Math.sqrt(sd[j]! / X.length) || 1;
  }
  return { mu, sd, Z: X.map((x) => [1, ...x.map((v, j) => (v - mu[j]!) / sd[j]!)]) };
}

/** Base fit on the training indices: coefficients, centre and scale. */
function fitBase(X: number[][], y: number[]): { beta: number[]; mu: number[]; sd: number[] } {
  const { mu, sd, Z } = standardise(X);
  return { beta: logistic(Z, y, PRIOR_L2, 60), mu, sd };
}
const scoreBase = (m: { beta: number[]; mu: number[]; sd: number[] }, x: number[]): number => {
  let z = m.beta[0]!;
  for (let j = 0; j < x.length; j++) z += m.beta[j + 1]! * ((x[j]! - m.mu[j]!) / m.sd[j]!);
  return sig(z);
};
const logitBase = (m: { beta: number[]; mu: number[]; sd: number[] }, x: number[]): number => {
  let z = m.beta[0]!;
  for (let j = 0; j < x.length; j++) z += m.beta[j + 1]! * ((x[j]! - m.mu[j]!) / m.sd[j]!);
  return z;
};

/** Newton on the five additive category shifts with the base logits held fixed as an offset. */
function fitShifts(z: number[], cats: number[], y: number[], k: number, lam = PRIOR_L2): number[] {
  const b = new Array(k).fill(0);
  for (let it = 0; it < 60; it++) {
    const A = Array.from({ length: k }, (_, r) => new Array(k).fill(0) as number[]);
    const g = new Array(k).fill(0);
    for (let i = 0; i < z.length; i++) {
      const c = cats[i]!;
      if (c < 0) continue;
      const p = sig(z[i]! + b[c]!);
      const w = Math.max(p * (1 - p), 1e-9);
      const r = y[i]! - p;
      g[c]! += r;
      A[c]![c]! += w;
    }
    for (let c = 0; c < k; c++) {
      g[c]! -= lam * b[c]!;
      A[c]![c]! += lam;
      if (A[c]![c]! < 1e-12) A[c]![c] = 1e-12;
    }
    let move = 0;
    for (let c = 0; c < k; c++) {
      const step = g[c]! / A[c]![c]!;
      b[c]! += step;
      move = Math.max(move, Math.abs(step));
    }
    if (move < 1e-11) break;
  }
  return b;
}

const mean = (a: number[]): number => a.reduce((s, v) => s + v, 0) / Math.max(a.length, 1);
const se = (a: number[]): number => {
  const m = mean(a);
  return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / Math.max(a.length, 1) / Math.max(a.length, 1));
};
const round = (x: number, d = 6): number => Number(x.toFixed(d));

export function fitPrior(s: Snap): PriorFit {
  const at = asOfMs(s);
  const P = s.protocols;
  const watch = new Set(s.watchlist);
  const y = P.map((p) => (p.symbol !== null || p.gecko_id !== null || p.mcap_usd !== null ? 1 : 0));
  const X = P.map((p) => plain(p, watch, at));

  const count = new Map<string, number>();
  for (const p of P) count.set(p.category, (count.get(p.category) ?? 0) + 1);
  const top = [...count.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, PRIOR_TOP)
    .map(([c]) => c);
  const catOf = P.map((p) => top.indexOf(p.category));

  const fit = fitBase(X, y);
  const zAll = X.map((x) => logitBase(fit, x));
  const shifts = fitShifts(zAll, catOf, y, top.length);
  const baseOdds = X.map((x) => scoreBase(fit, x));
  const odds = P.map((p, i) => {
    const c = catOf[i]!;
    return c < 0 ? baseOdds[i]! : sig(logitBase(fit, X[i]!) + shifts[c]!);
  });

  // one split: train, then score base and base+prior on the held-out rows
  const split = (train: number[], test: number[], lam = PRIOR_L2) => {
    const m = fitBase(train.map((i) => X[i]!), train.map((i) => y[i]!));
    const z = train.map((i) => logitBase(m, X[i]!));
    const sh = fitShifts(z, train.map((i) => catOf[i]!), train.map((i) => y[i]!), top.length, lam);
    const yy = test.map((i) => y[i]!);
    const zb = test.map((i) => logitBase(m, X[i]!));
    const pb = zb.map((v) => sig(v));
    const pp = zb.map((v, k) => sig(v + (catOf[test[k]!]! < 0 ? 0 : sh[catOf[test[k]!]!]!)));
    return { pb, pp, yy };
  };

  const shuffled = (pool: number[], rnd: () => number): number[] => {
    const a = [...pool];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [a[i], a[j]] = [a[j]!, a[i]!];
    }
    return a;
  };

  const all = P.map((_, i) => i);
  const random = lcg(SEED);
  const rows: { base: number[]; term: number[] }[] = [];
  const folds: number[][] = [];
  for (let s2 = 0; s2 < SPLITS; s2++) {
    const o = shuffled(all, random);
    const cut = Math.floor(o.length * 0.7);
    const { pb, pp, yy } = split(o.slice(0, cut), o.slice(cut));
    folds.push(o.slice(cut));
    rows.push({ base: [brier(pb, yy), auc(pb, yy)], term: [brier(pp, yy), auc(pp, yy)] });
  }
  const testRow = (name: string, base: number[][], term: number[][]): TestRow => {
    const d = base.map((b, i) => term[i]![0]! - b[0]!);
    return {
      name,
      base_brier: round(mean(base.map((b) => b[0]!))),
      term_brier: round(mean(term.map((t) => t[0]!))),
      delta: round(mean(d)),
      se: round(se(d)),
      wins: d.filter((v) => v < 0).length,
      n: d.length,
      base_auc: round(mean(base.map((b) => b[1]!))),
      term_auc: round(mean(term.map((t) => t[1]!))),
    };
  };
  const splits = testRow('category prior', rows.map((r) => r.base), rows.map((r) => r.term));

  // placebo, growth and chain count: one extra standardised column beside the base four
  const extra = (f: (p: Proto) => number) => P.map((p) => [...plain(p, watch, at), f(p)]);
  const random2 = lcg(SEED + 1);
  const placeboValue = new Map(P.map((p) => [p.slug, random2() * 2 - 1]));
  const variants = {
    placebo: extra((p) => placeboValue.get(p.slug) ?? 0),
    growth: extra((p) => (p.change_7d ?? 0) / 100),
    chain: extra((p) => p.chains.length),
  };
  const runExtra = (Xv: number[][]): TestRow => {
    const rnd = lcg(SEED + 2);
    const base: number[][] = [];
    const term: number[][] = [];
    for (let s2 = 0; s2 < SPLITS; s2++) {
      const o = shuffled(all, rnd);
      const cut = Math.floor(o.length * 0.7);
      const tr = o.slice(0, cut), te = o.slice(cut);
      const mb = fitBase(tr.map((i) => X[i]!), tr.map((i) => y[i]!));
      const ph = standardise(tr.map((i) => Xv[i]!));
      const beta = logistic(ph.Z, tr.map((i) => y[i]!), PRIOR_L2, 60);
      const yy = te.map((i) => y[i]!);
      const pb = te.map((i) => scoreBase(mb, X[i]!));
      const pt = te.map((i) => {
        let z = beta[0]!;
        const x = Xv[i]!;
        for (let j = 0; j < x.length; j++) z += beta[j + 1]! * ((x[j]! - ph.mu[j]!) / ph.sd[j]!);
        return sig(z);
      });
      base.push([brier(pb, yy), auc(pb, yy)]);
      term.push([brier(pt, yy), auc(pt, yy)]);
    }
    return testRow('', base, term);
  };
  const placebo = { ...runExtra(variants.placebo), name: 'placebo' };
  const growth = { ...runExtra(variants.growth), name: '7-day growth' };
  const chain = { ...runExtra(variants.chain), name: 'chain count' };

  // the same prior with CEX rows removed from training and scoring, and the five categories
  // re-picked from what is left, so the prior does not lose a slot to an absent venue
  const noCex = all.filter((i) => P[i]!.category !== 'CEX');
  const noCexCount = new Map<string, number>();
  for (const i of noCex) noCexCount.set(P[i]!.category, (noCexCount.get(P[i]!.category) ?? 0) + 1);
  const topNoCex = [...noCexCount.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, PRIOR_TOP)
    .map(([c]) => c);
  const rnd3 = lcg(SEED + 3);
  const cBase: number[][] = [];
  const cTerm: number[][] = [];
  for (let s2 = 0; s2 < CEX_SPLITS; s2++) {
    const o = shuffled(noCex, rnd3);
    const cut = Math.floor(o.length * 0.7);
    const tr = o.slice(0, cut), te = o.slice(cut);
    const catN = (i: number): number => topNoCex.indexOf(P[i]!.category);
    const m = fitBase(tr.map((i) => X[i]!), tr.map((i) => y[i]!));
    const sh = fitShifts(tr.map((i) => logitBase(m, X[i]!)), tr.map(catN), tr.map((i) => y[i]!), topNoCex.length);
    const yy = te.map((i) => y[i]!);
    const pb = te.map((i) => scoreBase(m, X[i]!));
    const pp = te.map((i) => {
      const c = catN(i);
      return sig(logitBase(m, X[i]!) + (c < 0 ? 0 : sh[c]!));
    });
    cBase.push([brier(pb, yy), auc(pb, yy)]);
    cTerm.push([brier(pp, yy), auc(pp, yy)]);
  }
  const cex = { ...testRow('CEX removed', cBase, cTerm), name: 'CEX removed' };

  // era split: train on the newer dated rows and score the older ones, then the reverse
  const dated = all.filter((i) => P[i]!.listed_at !== null);
  const oldI = dated.filter((i) => (P[i]!.listed_at as string) < '2024-01-01');
  const newI = dated.filter((i) => (P[i]!.listed_at as string) >= '2024-01-01');
  const eraOf = (tr: number[], te: number[]): [number, number] => {
    const { pb, pp, yy } = split(tr, te);
    return [auc(pb, yy), auc(pp, yy)];
  };
  const [eraOld, eraOldPrior] = eraOf(newI, oldI);
  const [eraNew, eraNewPrior] = eraOf(oldI, newI);

  // how far the prior moves the pre-token order
  const pre = all.filter((i) => y[i] === 0);
  const rankOf = (v: number[]): number[] => {
    const order = pre.map((i, k) => [v[i]!, k] as [number, number]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
    const out = new Array(pre.length).fill(0);
    order.forEach((e, k) => (out[e[1]!] = k + 1));
    return out;
  };
  const rb = rankOf(baseOdds);
  const rc = rankOf(odds);
  const mb = mean(rb), mc = mean(rc);
  let cov = 0, vb = 0, vc = 0;
  for (let i = 0; i < rb.length; i++) {
    cov += (rb[i]! - mb) * (rc[i]! - mc);
    vb += (rb[i]! - mb) ** 2;
    vc += (rc[i]! - mc) ** 2;
  }
  const topSet = (r: number[], k: number): Set<number> =>
    new Set(r.map((v, i) => [v, i] as [number, number]).sort((a, b) => a[0] - b[0]).slice(0, k).map((e) => pre[e[1]!]!));
  const t1 = topSet(rb, 40), t2 = topSet(rc, 40);
  let overlap = 0;
  for (const i of t1) if (t2.has(i)) overlap++;

  const shiftRows: ShiftRow[] = top.map((c, k) => {
    const members = all.filter((i) => P[i]!.category === c);
    const preMembers = members.filter((i) => y[i] === 0);
    const dp = preMembers.map((i) => odds[i]! - baseOdds[i]!);
    return {
      category: c,
      n_all: members.length,
      n_pre: preMembers.length,
      shift: round(shifts[k]!, 4),
      multiple: round(Math.exp(shifts[k]!), 3),
      mean_dp: round(mean(dp), 4),
    };
  });

  // sensitivity: the shipped five categories against every category with ten or more rows,
  // on the identical 30 splits, so the only difference is how much of the field the prior covers
  const wideCats = [...count.entries()].filter(([, n]) => n >= 10).map(([c]) => c).sort();
  const wideOf = P.map((p) => wideCats.indexOf(p.category));
  const wideB: number[] = [];
  for (const te of folds) {
    const inside = new Set(te);
    const tr = all.filter((i) => !inside.has(i));
    const m = fitBase(tr.map((i) => X[i]!), tr.map((i) => y[i]!));
    const shW = fitShifts(tr.map((i) => logitBase(m, X[i]!)), tr.map((i) => wideOf[i]!), tr.map((i) => y[i]!), wideCats.length);
    const yy = te.map((i) => y[i]!);
    wideB.push(brier(te.map((i) => sig(logitBase(m, X[i]!) + (wideOf[i]! < 0 ? 0 : shW[wideOf[i]!]!))), yy));
  }

  const undatedRows = all.filter((i) => P[i]!.listed_at === null);
  const countPre = y.filter((v) => v === 0).length;
  return {
    top,
    base_beta: fit.beta.map((v) => round(v, 4)),
    base_mu: fit.mu.map((v) => round(v, 4)),
    base_sd: fit.sd.map((v) => round(v, 4)),
    shifts: shiftRows,
    base_odds: baseOdds.map((v) => round(v, 6)),
    odds: odds.map((v) => round(v, 6)),
    counts: {
      n: P.length,
      pos: y.filter((v) => v === 1).length,
      pre: countPre,
      undated: undatedRows.length,
      undated_brier: round(brier(undatedRows.map((i) => odds[i]!), undatedRows.map((i) => y[i]!)), 4),
    },
    constant_brier: round(brier(y.map(() => mean(y)), y), 6),
    splits,
    placebo,
    growth,
    chain,
    cex,
    era_old_auc: round(eraOld),
    era_old_prior_auc: round(eraOldPrior),
    era_old_n: oldI.length,
    era_new_auc: round(eraNew),
    era_new_prior_auc: round(eraNewPrior),
    era_new_n: newI.length,
    rank_spearman: round(cov / Math.sqrt(vb * vc), 4),
    rank_overlap: overlap,
    rank_n: pre.length,
    sens: { shipped_brier: splits.term_brier, wide_brier: round(mean(wideB)), wide_k: wideCats.length, n: SPLITS },
  };
}
