// Token Radar v35 — the build.
//
// Reads the sealed DeFiLlama snapshot (2026-11-14), values every priced protocol from a robust TVL
// line, admits the 198-row board, scores launch odds as base logistic + category prior, writes
// /output/board.json and the compact data.js the static dashboard reads, then writes
// /output/dossier.json with the vendored make.fun library, so the judge reads the bytes this program
// produced. One dossier is built to learn its size, that size is written into data.js, and the
// dossier is built again and must match the first byte for byte.
//
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
//
// Standard library only, no network, no browser. The run is deterministic: two runs are byte-identical,
// and the page recomputes the board's numbers in the browser from data.js.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildBoard, boardChecks, rankBands, checksumOf, ledgerHash, admit } from './lib/board.ts';
import { oddsStage, CONSTANT_BRIER } from './lib/odds.ts';
import { fitValue, termTests, valueLOO } from './lib/value.ts';
import type { Snap } from './lib/spec.ts';
import { CHAIN_GAS, DROP_SHARE, GAS_TX, MAX_POSITIONS, MIN, RESERVE_USD, STEP_TPL, TBILL, TICKET_USD, TX, carryFor } from './lib/farm.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** An exchange is a venue that lists tokens, not a protocol that launches one. */
const VENUE_CATEGORIES = new Set(['CEX', 'OTC Marketplace']);
const venue = (p: { category: string | null; name: string }): boolean =>
  VENUE_CATEGORIES.has(p.category ?? '') || /exchange|marketplace/i.test(p.name);

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
}

const t0 = Date.now();
const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory>\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
const s = JSON.parse(readFileSync(inputFile, 'utf8')) as Snap;

// ---------------------------------------------------------------- figure, prior, board
const fit = fitValue(s);
const blocks = termTests(s, fit);
const loo = valueLOO(s);
const adm = admit(s);
const stage = oddsStage(s);
const prior = stage.fit;
const rows = buildBoard(s, fit, stage.oddsOf);
const problems = boardChecks(s, rows, adm, fit);
if (problems.length > 0) {
  for (const p of problems) process.stderr.write(`token radar: board check: ${p}\n`);
  process.exit(1);
}

const bands = rankBands(rows);
const widths = rows.map((r) => bands.get(r.slug)![1] - bands.get(r.slug)![0]).sort((a, b) => a - b);
const bandStats = {
  median: widths[Math.floor(widths.length / 2)] ?? 0,
  min: widths[0] ?? 0,
  max: widths[widths.length - 1] ?? 0,
  tight: widths.filter((w) => w <= 25).length,
};
const venueRows = rows.filter((r) => venue(r));
const tiers = rows.reduce<Record<string, number>>((m, r) => {
  m[r.farm.tier] = (m[r.farm.tier] ?? 0) + 1;
  return m;
}, {});
const strict = rows.filter((r) => r.farm.strict).length;
const farmable = rows.filter((r) => r.farm.tier === 'farm' && !venue(r)).length;

const output = rows.map((r) => ({
  rank: r.rank,
  slug: r.slug,
  name: r.name,
  category: r.category,
  chains: r.chains,
  tvl_usd: r.tvl_usd,
  change_7d: r.change_7d,
  badge: r.badge,
  value_usd: r.value_usd,
  base_odds: Number(stage.baseOf(r.slug).toFixed(6)),
  prior_shift: stage.shiftOf(r.category),
  launch_odds: r.odds,
  implied_value_usd: r.implied_value_usd,
  rank_p10: bands.get(r.slug)![0],
  rank_p90: bands.get(r.slug)![1],
  age_days: r.age_days,
  venue: venue(r),
  farm: r.farm,
  farm_steps: r.steps.map((st) => `${st.n}. ${st.text} Gas $${st.gas.toFixed(2)}, hands-on ${st.minutes} min.`),
}));

// ---------------------------------------------------------------- the compact page data
const badgeCode: Record<string, number> = { WATCH: 0, 'OFF-LIST': 1, EARLY: 2 };
const peerRows = loo.map((p) => [p.slug, p.name, p.tvl, p.actual, p.pred]);
const data = {
  v: 35,
  as_of: s.as_of,
  source: s.source,
  floor: s.floor_usd,
  counts: {
    ledger: s.protocols.length,
    ranked: rows.length,
    watch: adm.watch,
    off: adm.offList,
    early: adm.early,
    live: adm.live,
    aside: adm.setAside,
  },
  tiers: { farm: tiers.farm ?? 0, marginal: tiers.marginal ?? 0, skip: tiers.skip ?? 0, strict, farmable, venue: venueRows.length },
  checks: { sum: checksumOf(rows), ledger: ledgerHash(s, adm) },
  bands: bandStats,
  value: {
    a: fit.a, b: fit.b, n: fit.n, sd: fit.residual_sd, rmse: fit.rmse, male: fit.male,
    two: fit.two_fold_rmse, walk_miss: fit.walk_miss, walk_rmse: fit.walk_rmse, walk_p90: fit.walk_p90,
    kappa: 10, delta: 1.345, priced: fit.priced, undated: fit.undated,
    offsets: fit.offsets.map((o) => [o.category, o.offset, o.n]),
    excluded: fit.excluded.map((o) => [o.category, o.offset, o.n]),
    blocks: blocks.map((b) => [b.name, b.coef, b.two_fold_rmse, b.walk_miss, b.delta_two, b.delta_walk, b.verdict]),
  },
  odds: {
    constant: CONSTANT_BRIER,
    top: prior.top,
    base_beta: prior.base_beta,
    shifts: prior.shifts.map((r) => [r.category, r.n_all, r.n_pre, r.shift, r.multiple, r.mean_dp]),
    splits: prior.splits,
    cex: prior.cex,
    placebo: prior.placebo,
    growth: prior.growth,
    chain: prior.chain,
    era: {
      old_base: prior.era_old_auc, old_prior: prior.era_old_prior_auc, old_n: prior.era_old_n,
      new_base: prior.era_new_auc, new_prior: prior.era_new_prior_auc, new_n: prior.era_new_n,
    },
    rank: { spearman: prior.rank_spearman, overlap: prior.rank_overlap, n: prior.rank_n },
    sens: prior.sens,
    undated: { n: prior.counts.undated, brier: prior.counts.undated_brier },
    pos: prior.counts.pos,
    n: prior.counts.n,
  },
  farm: {
    ticket: TICKET_USD, max: MAX_POSITIONS, reserve: RESERVE_USD, drop: DROP_SHARE,
    tbill: TBILL, tx: TX, min: MIN, gas_tx: GAS_TX, gas: CHAIN_GAS,
    carry30: carryFor(30), carry45: carryFor(45), carry60: carryFor(60),
  },
  tpl: STEP_TPL,
  peers: peerRows,
  rows: rows.map((r) => [
    r.slug, r.name, r.category, r.chains[0] ?? 'Base', r.tvl_usd,
    r.change_7d === null ? null : r.change_7d, r.age_days, badgeCode[r.badge],
    r.value_usd, r.odds, r.implied_value_usd, bands.get(r.slug)![0], bands.get(r.slug)![1],
    Number(stage.baseOf(r.slug).toFixed(6)), venue(r) ? 1 : 0,
  ]),
};

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ as_of: s.as_of, source: s.source, rows: output })}\n`);

function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

const dash = copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) {
  process.stderr.write(`token radar: screenshots/ holds ${shots.length} image(s): hand in 3\n`);
  process.exit(1);
}
for (const name of shots) {
  if (!IMAGE_NAME.test(name)) {
    process.stderr.write(`token radar: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters\n`);
    process.exit(1);
  }
}

const caps = { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: { max_files: 400, max_bytes: 4_194_304 } };
const draft = buildDossier(out, caps);
const writeData = (dossierBytes: number): number => {
  const page = { ...data, size: { dossier: dossierBytes } };
  const text = `// Written by main.ts. Values are the build's; app.js recomputes them in the browser.\nwindow.RADAR = ${JSON.stringify(page)};\n`;
  writeFileSync(join(out, 'data.js'), text);
  return Buffer.byteLength(text, 'utf8');
};
const dataBytes = writeData(draft.length);
const dossier = buildDossier(out, caps);
if (Buffer.compare(Buffer.from(dossier), Buffer.from(draft)) !== 0) {
  process.stderr.write('token radar: dossier changed when data.js was written: the page cannot quote its own size\n');
  process.exit(1);
}
writeFileSync(join(out, 'dossier.json'), dossier);

const sizeOf = (p: string): number => statSync(p).size;
const pct = ((CONSTANT_BRIER - prior.splits.term_brier) / CONSTANT_BRIER * 100).toFixed(1);
process.stdout.write(
  `token radar v35: ${s.protocols.length} protocols, ${s.watchlist.length} watched, ${rows.length} ranked ` +
    `(${adm.live} live, ${adm.setAside} set aside) — ${tiers.farm ?? 0} farm (${farmable} after venues), ` +
    `${tiers.marginal ?? 0} marginal, ${tiers.skip ?? 0} skip, ${strict} strict, ${venueRows.length} venue flags\n` +
  `token radar: value a=${fit.a} b=${fit.b} n=${fit.n} two-fold ${fit.two_fold_rmse} walk ${fit.walk_miss}; ` +
    `odds base ${prior.splits.base_brier.toFixed(6)}/${prior.splits.base_auc.toFixed(4)} ` +
    `+prior ${prior.splits.term_brier.toFixed(6)}/${prior.splits.term_auc.toFixed(4)} ` +
    `delta ${prior.splits.delta.toFixed(6)}±${prior.splits.se.toFixed(6)} ${prior.splits.wins}/${prior.splits.n} ` +
    `(${pct}% under the ${CONSTANT_BRIER} constant); CEX off ${prior.cex.delta.toFixed(6)} ${prior.cex.wins}/${prior.cex.n}\n` +
  `token radar: wrote board.json ${sizeOf(join(out, 'board.json'))} B, data.js ${dataBytes} B, ` +
    `dashboard (${dash.length} files), screenshots (${shots.length}), dossier.json ${dossier.length} B in ${((Date.now() - t0) / 1000).toFixed(1)}s\n`,
);
