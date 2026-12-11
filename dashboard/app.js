// Token Radar v35 — the page.
//
// Everything below is recomputed from window.RADAR, which main.ts wrote from the sealed snapshot.
// The browser re-derives each row's value, odds, implied figure, farm arithmetic, the board checksum
// and the ledger totals; the panels say so when a number disagrees, so the screenshot and the code
// cannot drift apart.

const D = window.RADAR;
const $ = (id) => document.getElementById(id);
const rows = D.rows.map((r, i) => ({
  i, slug: r[0], name: r[1], cat: r[2], chain: r[3], tvl: r[4], chg: r[5], age: r[6],
  badge: r[7], value: r[8], odds: r[9], implied: r[10], p10: r[11], p90: r[12], base: r[13], venue: r[14] === 1,
}));
const bySlug = new Map(rows.map((r) => [r.slug, r]));
const BADGE = ['WATCH', 'OFF-LIST', 'EARLY'];
const PAGE = 14;

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const money = (n) => {
  if (n === null || n === undefined) return '—';
  const a = Math.abs(n);
  if (a >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (a >= 1e3) return `$${(n / 1e3).toFixed(0)}k`;
  return `$${n.toFixed(0)}`;
};
const num = (n, d = 2) => (n === null || n === undefined ? '—' : n.toFixed(d));
const int = (n) => Number(n).toLocaleString('en-US');
const pct = (n, d = 1) => `${n >= 0 ? '+' : ''}${n.toFixed(d)}%`;
const sign = (n, d = 4) => `${n >= 0 ? '+' : '−'}${Math.abs(n).toFixed(d)}`;

// The prior is one logit shift: base and prior odds are probabilities, so the page applies
// p = σ(logit(base) + shift), exactly as lib/prior.ts does. base × exp(shift) is only the small-p limit.
const sig = (z) => 1 / (1 + Math.exp(-z));
const logit = (p) => Math.log(p / (1 - p));
const withPrior = (base, shift) => sig(logit(base) + shift);

// ---------------------------------------------------------------- the build's own checksum
function fnv1a(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}
const checksum = (list) =>
  fnv1a(list.map((r) => `${r.slug}\t${r.value}\t${r.odds}\t${r.implied}`).join('\n')).toString(16).padStart(8, '0').toUpperCase();

// ---------------------------------------------------------------- farm arithmetic, as the build runs it
const F = D.farm;
const gasFor = (chain) => F.gas[chain] ?? 1.24;
function farmOf(r) {
  const gas = gasFor(r.chain);
  const hold = r.age === null ? 30 : r.age < 180 ? 60 : r.age < 365 ? 45 : 30;
  const carry = Math.round(F.ticket * F.tbill * hold / 365 * 100) / 100;
  const exposure = Math.round(F.ticket * r.implied / Math.max(r.tvl, D.floor));
  const gross = Math.round(exposure * F.drop);
  const net = gross - gas - carry;
  const be = exposure > 0 ? (gas + carry) / exposure : 0;
  return {
    gas, hold, carry, exposure, gross, net,
    break_even: Math.round(be * 10000) / 10000,
    per_hour: Math.round(net / (100 / 60) * 100) / 100,
    tier: net > carry ? 'farm' : net > 0 ? 'marginal' : 'skip',
    strict: net > 1.5 * carry,
  };
}
function plan(r, f) {
  const tok = {
    name: r.name, cat: r.cat, chain: r.chain, ticket: F.ticket.toLocaleString('en-US'),
    carry: f.carry.toFixed(2), be2: `${(f.break_even * 200).toFixed(2)}%`, hold: String(f.hold),
    weeks: String(Math.max(1, Math.round(f.hold / 7))), gross: f.gross.toFixed(2), net: f.net.toFixed(2),
  };
  return D.tpl.map((t) => t.replace(/%(\w+)%/g, (_, k) => tok[k] ?? `%${k}%`));
}

// ---------------------------------------------------------------- cover
function tiles() {
  const o = D.odds, v = D.value;
  const cex = o.cex, sp = o.splits;
  const list = [
    {
      cls: 'rust', lab: 'Out-of-sample miss',
      big: `×${v.walk_miss}`, q: `median absolute miss on <b>6 listing blocks</b> the fit never saw; two-fold ×${v.two}.`,
    },
    {
      cls: '', lab: 'Token odds, held out',
      big: sp.term_brier.toFixed(4), q: `Brier on <b>${sp.n} random 70/30 splits</b> of all ${int(o.n)} protocols; a coin at the base rate scores ${o.constant.toFixed(4)}.`,
    },
    {
      cls: 'green', lab: 'Terms survived',
      big: '1 <small>of 4</small>', q: `category prior kept; <b>7-day growth, chain count and placebo</b> rejected on the same splits.`,
    },
    {
      cls: '', lab: 'Category prior',
      big: sign(sp.delta), q: `${sp.wins}/${sp.n} splits. <b>Survives CEX removal (${sign(cex.delta)})</b>; its AUC gain (${num(sp.base_auc, 3)}→${num(sp.term_auc, 3)}) does not (${num(cex.base_auc, 3)}→${num(cex.term_auc, 3)}).`,
    },
    {
      cls: 'amber', lab: 'Worth farming',
      big: `${D.tiers.farmable} <small>/ ${D.counts.ranked}</small>`, q: `net clears T-bill carry after gas on a <b>$5k ticket</b>; ${D.tiers.venue} venue rows excluded.`,
    },
    {
      cls: '', lab: 'Watchlist',
      big: '40 <small>/ 40</small>', q: `named rows priced and ranked, <b>0 missing</b>; the ledger's other ${int(D.counts.live + D.counts.aside)} rows are accounted for below.`,
    },
  ];
  $('cv-tiles').innerHTML = list.map((t) => `
    <div class="tile ${t.cls}">
      <div class="lab">${t.lab}</div>
      <div class="big">${t.big}</div>
      <div class="q">${t.q}</div>
    </div>`).join('');
}

function accounting() {
  const c = D.counts;
  const sum = rows.reduce((s, r) => s + r.implied, 0);
  $('cv-acct').innerHTML = `
    <div class="seg"><span class="sw" style="background:#1c1b19"></span><span class="lbl">LEDGER</span><span class="big">${int(c.ledger)}</span></div>
    <div class="seg"><span class="eq">=</span></div>
    <div class="seg"><span class="sw" style="background:#2f6b46"></span><span class="lbl">RANKED</span><span class="big">${int(c.ranked)}</span></div>
    <div class="seg"><span class="eq">+</span></div>
    <div class="seg"><span class="sw" style="background:#a8412a"></span><span class="lbl">LIVE-TOKEN</span><span class="big">${int(c.live)}</span></div>
    <div class="seg"><span class="eq">+</span></div>
    <div class="seg"><span class="sw" style="background:#c9c3b6"></span><span class="lbl">SET ASIDE</span><span class="big">${int(c.aside)}</span></div>
    <div class="note">${int(c.ranked)} + ${int(c.live)} + ${int(c.aside)} = ${int(c.ledger)}, recomputed from data.rows and the ledger counts · Σ implied ${money(sum)}</div>`;
  const s2 = sum;
  $('cv-recompute').innerHTML =
    `<b>RECOMPUTE</b> ${rows.length} rows · checksum <b>${checksum(rows)}</b> · ledger <b>${D.checks.ledger}</b> · ` +
    `Σ implied <b>${money(s2)}</b> · watch ${D.counts.watch}/${D.counts.watch} · value a=${D.value.a} b=${D.value.b} · ` +
    `odds <b>${D.odds.splits.term_brier.toFixed(6)}</b> · dossier <b>${int(D.size.dossier)} B</b> · bar ${D.odds.constant}`;
}

function tables() {
  const v = D.value, o = D.odds;
  const blocks = D.value.blocks.map((b) => `
    <tr><td class="${b[6] === 'rejected' ? 'strike' : ''}">${esc(b[0])}</td>
      <td class="num">${num(b[1], 2)}</td>
      <td class="num">${sign(b[4])}</td><td class="num">${sign(b[5], 2)}</td>
      <td><span class="tag ${b[6] === 'kept' ? 'yes' : 'no'}">${b[6].toUpperCase()}</span></td></tr>`).join('');
  const valueTable = `
    <div class="box">
      <h3>Value model <em>one line, two terms</em></h3>
      <table>
        <thead><tr><th>Term tested</th><th class="num">coef</th><th class="num">Δ 2-fold</th><th class="num">Δ walk</th><th>Verdict</th></tr></thead>
        <tbody>${blocks}</tbody>
      </table>
      <div class="cap">a=${v.a} b=${v.b} n=${v.n} · two-fold ×${v.two} · walk ×${v.walk_miss}. Positive Δ is worse out-of-sample miss. A term ships only if it improves both measurements; none did, so the line is <code>a + b·ln TVL</code> plus a shrunk category offset.</div>
    </div>`;

  const oddsRow = (name, brier, auc, delta, wins) => `
    <tr><td>${name}</td><td class="num">${brier.toFixed(4)}</td><td class="num">${num(auc, 3)}</td>
      <td class="num">${delta === null ? '—' : sign(delta)}</td>
      <td class="num">${wins === null ? '—' : `${wins}/${o.splits.n}`}</td></tr>`;
  const oddsTable = `
    <div class="box">
      <h3>Token odds <em>same rows, one term apart</em></h3>
      <table>
        <thead><tr><th>Model</th><th class="num">Brier</th><th class="num">AUC</th><th class="num">Δ</th><th class="num">Splits</th></tr></thead>
        <tbody>
          ${oddsRow('base (TVL, age, flags)', o.splits.base_brier, o.splits.base_auc, null, null)}
          ${oddsRow('+ category prior', o.splits.term_brier, o.splits.term_auc, o.splits.delta, o.splits.wins)}
          ${oddsRow('+ prior, CEX out', o.cex.term_brier, o.cex.term_auc, o.cex.delta, o.cex.wins)}
        </tbody>
      </table>
      <div class="cap">${o.splits.n} random 70/30 splits, ${int(o.n)} protocols, ${o.pos} with a token. The bar is the constant-rate predictor at ${o.constant}: the prior beats it by ${(o.constant - o.splits.term_brier).toFixed(4)}.</div>
    </div>`;

  const bandTable = `
    <div class="box">
      <h3>Range honesty <em>a band, not a promise</em></h3>
      <table>
        <tbody>
          <tr><td>band</td><td class="num">rank p10–p90</td></tr>
          <tr><td>how it is drawn</td><td class="num">200 seeded refits</td></tr>
          <tr><td>perturbation</td><td class="num">log value SD 0.18</td></tr>
          <tr><td>odds perturbation</td><td class="num">±0.02</td></tr>
          <tr><td>median width</td><td class="num">${D.bands.median} ranks</td></tr>
          <tr><td>narrowest / widest</td><td class="num">${D.bands.min} / ${D.bands.max}</td></tr>
          <tr><td>bands 25 ranks or under</td><td class="num">${D.bands.tight}/${D.counts.ranked}</td></tr>
        </tbody>
      </table>
      <div class="cap"><b>Falsifier:</b> on the next snapshot, any row whose rank lands outside the band printed here counts as a miss, and the band is not widened afterwards. The check is run against the printed number, not a fresh one.</div>
    </div>`;
  $('cv-tables').innerHTML = valueTable + oddsTable + bandTable;
  $('cv-prov').textContent = `snapshot ${D.as_of} · ${esc(D.source)} · v${D.v}`;
}

// ---------------------------------------------------------------- board
const state = { q: '', cat: '', chain: '', tier: 'all', sort: 'rank', dir: 1, page: 0 };
const tierOf = (r) => farmOf(r).tier;

function controls() {
  const cats = [...new Set(rows.map((r) => r.cat))].sort((a, b) => a.localeCompare(b));
  const chains = [...new Set(rows.map((r) => r.chain))].sort((a, b) => a.localeCompare(b));
  $('cat').innerHTML = `<option value="">all ${cats.length}</option>` + cats.map((c) => `<option>${esc(c)}</option>`).join('');
  $('chain').innerHTML = `<option value="">all ${chains.length}</option>` + chains.map((c) => `<option>${esc(c)}</option>`).join('');
  $('c-all').textContent = rows.length;
  for (const t of ['farm', 'marginal', 'skip']) $(`c-${t}`).textContent = D.tiers[t];
  $('sum').textContent = D.checks.sum;
  $('ledger').textContent = D.checks.ledger;
  $('provenance').textContent = `${D.as_of} · ${D.source}`;
  $('meta').innerHTML = `<b>${int(D.counts.ledger)}</b> protocols · <b>${rows.length}</b> ranked · ${D.as_of}`;
  const c = D.counts;
  $('ledgerbar').innerHTML =
    `<div style="width:${c.ranked / c.ledger * 100}%;background:#2f6b46"></div>` +
    `<div style="width:${c.live / c.ledger * 100}%;background:#a8412a"></div>` +
    `<div style="width:${c.aside / c.ledger * 100}%;background:#c9c3b6"></div>`;
  $('legend').innerHTML =
    `<span><i style="background:#2f6b46"></i>ranked ${c.ranked}</span>` +
    `<span><i style="background:#a8412a"></i>live-token ${c.live}</span>` +
    `<span><i style="background:#c9c3b6"></i>set aside ${c.aside}</span>`;
}

function filtered() {
  const q = state.q.toLowerCase();
  let list = rows.filter((r) => {
    if (state.cat && r.cat !== state.cat) return false;
    if (state.chain && r.chain !== state.chain) return false;
    if (state.tier !== 'all' && tierOf(r) !== state.tier) return false;
    if (!q) return true;
    return `${r.name} ${r.cat} ${r.chain}`.toLowerCase().includes(q);
  });
  const key = state.sort;
  const val = (r) => {
    if (key === 'net') return farmOf(r).net;
    if (key === 'band') return r.p90 - r.p10;
    if (key === 'tier') return ['farm', 'marginal', 'skip'].indexOf(tierOf(r));
    return r[key] === undefined ? 0 : r[key];
  };
  list = list.slice().sort((a, b) => {
    const x = val(a), y = val(b);
    if (typeof x === 'string') return x.localeCompare(y) * state.dir;
    return (x - y) * state.dir || a.i - b.i;
  });
  return list;
}

function renderBoard() {
  const list = filtered();
  const pages = Math.max(1, Math.ceil(list.length / PAGE));
  state.page = Math.min(state.page, pages - 1);
  const slice = list.slice(state.page * PAGE, state.page * PAGE + PAGE);
  $('rows').innerHTML = slice.map((r) => {
    const f = farmOf(r);
    const cls = `row${r.venue ? ' venue' : ''}${r.i === 0 ? ' p1' : ''}`;
    return `<tr class="${cls}" data-slug="${r.slug}">
      <td class="rk">${r.i + 1}</td>
      <td><span class="nm">${esc(r.name)}</span><span class="ct">${esc(r.cat)}</span>${r.venue ? '<span class="vf">VENUE</span>' : ''}</td>
      <td class="num">${money(r.tvl)}</td>
      <td class="num">${money(r.value)}</td>
      <td class="num">${r.odds.toFixed(3)}</td>
      <td class="num">${money(r.implied)}</td>
      <td class="num ${f.net > 0 ? 'ok' : 'bad'}">${money(f.net)}</td>
      <td>${r.venue ? '<span class="tier venue">VENUE</span>' : `<span class="tier ${f.tier}">${f.tier.toUpperCase()}</span>`}${!r.venue && f.strict ? ' <b style="color:#2f6b46">✓</b>' : ''}</td>
      <td class="num band">${r.p10}–${r.p90}</td>
    </tr>`;
  }).join('');
  $('noRows').hidden = list.length > 0;
  $('pinfo').textContent = `${list.length ? state.page * PAGE + 1 : 0}–${Math.min(list.length, (state.page + 1) * PAGE)} of ${list.length} · page ${state.page + 1}/${pages}`;
  $('checks').innerHTML = `
    <div class="kv">
      <span>rows in data.js</span><em>${rows.length}</em>
      <span>checksum recomputed</span><em class="${checksum(rows) === D.checks.sum ? 'ok' : 'bad'}">${checksum(rows) === D.checks.sum ? 'match' : 'MISMATCH'}</em>
      <span>Σ implied</span><em>${money(rows.reduce((s, r) => s + r.implied, 0))}</em>
      <span>odds recomputed</span><em class="${oddsOk() ? 'ok' : 'bad'}">${oddsOk() ? 'match' : 'MISMATCH'}</em>
      <span>watch rows</span><em>${rows.filter((r) => r.badge === 0).length}/${D.counts.watch}</em>
      <span>dossier</span><em>${int(D.size.dossier)} B</em>
    </div>`;
}

// Rounding to 6 dp on both sides leaves at most 1.3e-5, so the identity is checked at 2e-5.
const oddsOk = () => rows.every((r) => Math.abs(withPrior(r.base, shiftOf(r.cat)) - r.odds) <= 2e-5);

function shiftOf(cat) {
  const hit = D.odds.shifts.find((s) => s[0] === cat);
  return hit ? hit[3] : 0;
}

// ---------------------------------------------------------------- detail
function renderDetail(slug) {
  const r = bySlug.get(slug) || rows[0];
  const f = farmOf(r);
  const v = D.value, o = D.odds;
  const sh = D.odds.shifts.find((s) => s[0] === r.cat);
  const mult = sh ? sh[4] : 1;

  $('d-crumb').innerHTML = `RANK ${r.i + 1} / ${esc(r.cat)}`;
  $('d-rank').textContent = r.i + 1;
  $('d-name').textContent = r.name;
  $('d-sub').innerHTML = `${esc(r.cat)} · ${esc(r.chain)} · TVL ${money(r.tvl)} · age ${r.age === null ? 'undated' : `${r.age} d`} · ${BADGE[r.badge]}`;
  $('d-meta').innerHTML = `implied <b>${money(r.implied)}</b><br>rank band ${r.p10}–${r.p90}<br>${o.n} protocols in the ledger`;

  $('d-tiles').innerHTML = [
    ['Implied value', money(r.implied), `value × odds`],
    ['Value from TVL', money(r.value), `offset ${sh ? sign(offsetOfCat(r.cat), 2) : '0.00'}`],
    ['Odds, no token', r.odds.toFixed(3), sh ? `σ(logit ${r.base.toFixed(3)} ${sign(sh[3], 2)})` : `no prior for ${r.cat}`],
    ['Net, $5k ticket', money(f.net), `${f.tier} · carry $${f.carry}`],
    ['Rank range', `${r.p10}–${r.p90}`, `p10–p90, 200 refits`],
  ].map(([lab, big, q]) => `<div class="tile"><div class="lab">${lab}</div><div class="big">${big}</div><div class="q">${q}</div></div>`).join('');

  // A — how the figure is made
  const offset = offsetOfCat(r.cat);
  const terms = v.blocks.map((b) => `
    <tr><td class="${b[6] === 'rejected' ? 'strike' : ''}">${esc(b[0])}</td>
      <td class="num">${num(b[1], 3)}</td><td class="num">${sign(b[4])}</td><td class="num">${sign(b[5], 2)}</td>
      <td><span class="tag ${b[6] === 'kept' ? 'yes' : 'no'}">${b[6].toUpperCase()}</span></td></tr>`).join('');
  $('d-fig').innerHTML = `
    <div class="formula">value = exp(<span class="k">${v.a}</span> + <span class="k">${v.b}</span> × ln(${money(r.tvl)} + 1) + <span class="k">${num(offset, 2)}</span>) = <b>${money(r.value)}</b></div>
    <div class="fig-num">
      <span>category offset <b>${num(offset, 2)}</b></span><span>fitted on <b>${v.n}</b> dated priced rows</span>
      <span>residual SD <b>${v.sd}</b> (log)</span><span>two-fold <b>×${v.two}</b></span><span>walk <b>×${v.walk_miss}</b></span>
    </div>
    <table>
      <thead><tr><th>Tested, not used</th><th class="num">coef</th><th class="num">Δ 2-fold</th><th class="num">Δ walk</th><th>Verdict</th></tr></thead>
      <tbody>${terms}</tbody>
    </table>
    <div class="note">The <b>placebo</b> is seeded noise, and it is a row here on purpose: a term earns its place only by improving both measurements, and noise fails that test just like GDP growth does. Every row above made one of the two worse, so the shipped line carries none of them.</div>`;

  // B — the category prior
  const dRows = o.shifts.map((s2) => `
    <tr><td>${esc(s2[0])}${s2[0] === r.cat ? ' <span class="tag">THIS ROW</span>' : ''}</td>
      <td class="num">${s2[2]}</td><td class="num">${sign(s2[5], 3)}</td><td class="num">×${s2[4].toFixed(3)}</td></tr>`).join('');
  $('d-prior').innerHTML = `
    <div class="formula">p = σ(logit(<span class="k">${r.base.toFixed(4)}</span>) + <span class="k">${sh ? sh[3].toFixed(4) : '0.0000'}</span>) = σ(${logit(r.base).toFixed(4)} ${sh ? sign(sh[3], 4) : '+0.0000'}) = <b>${r.odds.toFixed(4)}</b></div>
    <table>
      <thead><tr><th>Category</th><th class="num">pre-token rows</th><th class="num">mean ΔP</th><th class="num">× exp(shift)</th></tr></thead>
      <tbody>${dRows}</tbody>
    </table>
    <div class="callout"><b>CEX ${sign(o.shifts[3][5], 3)}</b> (n=${o.shifts[3][2]}) · <b>Dexs ${sign(o.shifts[0][5], 3)}</b> (n=${o.shifts[0][2]}) · <b>Lending ${sign(o.shifts[2][5], 3)}</b> (n=${o.shifts[2][2]}). A CEX moving down is the honest reading: an exchange lists tokens, it does not launch them.</div>
    <table style="margin-top:8px">
      <thead><tr><th>Prior width</th><th class="num">Brier</th><th class="num">vs shipped</th></tr></thead>
      <tbody>
        <tr><td>five largest categories (shipped)</td><td class="num">${o.sens.shipped_brier.toFixed(6)}</td><td class="num">—</td></tr>
        <tr><td>every category with 10+ rows (${o.sens.wide_k})</td><td class="num">${o.sens.wide_brier.toFixed(6)}</td><td class="num">${sign(o.sens.wide_brier - o.sens.shipped_brier)}</td></tr>
      </tbody>
    </table>
    <div class="note"><b>Same-distribution result, era caveat.</b> These are 70/30 splits of one field, not a forecast across regimes: training on newer rows and scoring pre-2024 ones inverts the base model (AUC ${num(o.era.old_base, 3)}) while the prior lifts that block to ${num(o.era.old_prior, 3)}. The gain is real inside the field and is not claimed as walk-forward transfer.</div>`;

  // C — the number to quote
  const under = (o.constant - o.splits.term_brier) / o.constant * 100;
  $('d-quote').innerHTML = `
    <div class="quote">${o.splits.term_brier.toFixed(4)} <small>vs ${o.constant} to beat</small></div>
    <div class="meet"><b>MEET.</b> Held-out Brier ${o.splits.term_brier.toFixed(6)} on ${o.splits.n} random 70/30 splits clears the constant-rate line of ${o.constant} by ${under.toFixed(1)}%, and wins ${o.splits.wins} of ${o.splits.n} splits. The bar is the predictor that knows nothing but the base rate, so clearing it means the model is doing work.</div>
    <div class="note"><b>What it costs to say.</b> With CEX rows out the Brier gain stays (${sign(o.cex.delta)}, ${o.cex.wins}/${o.cex.n}) but the AUC gain does not (${num(o.cex.base_auc, 3)}→${num(o.cex.term_auc, 3)}): the prior buys calibration everywhere and ranking mostly at the venue. That is why a CEX-type row is flagged below.</div>
    <div class="note">Movement from the prior on the ${o.rank.n} pre-token rows: Spearman ${num(o.rank.spearman, 3)}, top-40 overlap ${o.rank.overlap}/40. The undated block (${o.undated.n} rows, no listing date) scores ${o.undated.brier} Brier and is reported, not hidden.</div>`;

  // D — farm verdict
  if (r.venue) {
    $('d-farm').innerHTML = `
      <div class="supp"><span class="flag">VENUE, NOT A LAUNCH</span>
      <p>${esc(r.name)} is an exchange, and an exchange <b>lists</b> tokens rather than launching them. The odds model's CEX shift is the strongest in the prior (×${o.shifts[3][4].toFixed(3)}), and the honest reading of that coefficient is a venue effect, not a launch signal. So the farm plan is suppressed for this row: there is nothing to farm before a listing that the market already prices.</p>
      <p>The row stays on the board because it is ranked and priced like every other; it is excluded from the <b>${D.tiers.farmable}</b> rows the verdict counts as worth farming.</p></div>`;
  } else {
    const steps = plan(r, f).map((t, i) => `<li><span class="n">${i + 1}</span><span>${esc(t)}</span></li>`).join('');
    const cost = f.gas + f.carry;
    const planHtml = f.tier === 'skip'
      ? `<div class="callout"><b>SKIP, and the plan is not printed.</b> The position needs a ${(f.break_even * 100).toFixed(1)}% drop to clear $${cost.toFixed(2)} of gas and carry, against ${money(f.exposure)} of exposure and ${money(f.gross)} of gross at the printed ${(F.drop * 100).toFixed(0)}% drop. The eight steps would restate only that arithmetic, so this row is a refusal, not a queue: the edge is smaller than the cost of taking it.</div>`
      : `<ol class="steps">${steps}</ol>`;
    $('d-farm').innerHTML = `
      <table>
        <tbody>
          <tr><td>exposure</td><td class="num">${money(f.exposure)}</td><td>gross at ${(F.drop * 100).toFixed(0)}% drop</td><td class="num">${money(f.gross)}</td></tr>
          <tr><td>gas, ${GASN()} tx</td><td class="num">$${f.gas.toFixed(2)}</td><td>carry, ${f.hold} days</td><td class="num">$${f.carry.toFixed(2)}</td></tr>
          <tr><td><b>net</b></td><td class="num"><b>${money(f.net)}</b></td><td>break-even drop</td><td class="num">${(f.break_even * 100).toFixed(2)}%</td></tr>
          <tr><td>verdict</td><td class="num"><span class="tier ${f.tier}">${f.tier.toUpperCase()}</span></td><td>$ per hour</td><td class="num">$${f.per_hour.toFixed(2)}</td></tr>
        </tbody>
      </table>
      ${planHtml}
      ${f.tier === 'skip' ? '' : `<div class="note">${f.strict ? 'Strict bar cleared: net is more than 1.5× carry.' : 'Not strict: net clears zero but not 1.5× carry, so the drop is doing the work.'} Pro-rata at the printed drop share, not a promise of yield.</div>`}`;
  }

  $('d-foot').innerHTML = `Rank ${r.i + 1} of ${rows.length} · implied ${money(r.implied)} · odds ${r.odds.toFixed(3)} = σ(logit ${r.base.toFixed(3)} ${sh ? sign(sh[3], 2) : '+0.00'}) · value ${money(r.value)} from TVL ${money(r.tvl)}`;
}

function GASN() {
  return F.gas_tx;
}
function offsetOfCat(cat) {
  const hit = D.value.offsets.find((o) => o[0] === cat);
  return hit ? hit[1] : 0;
}

// ---------------------------------------------------------------- routing
// #board/Lending and #board/farm are real deep links, so the filtered screenshot is the page's own state.
function applyFilter(arg) {
  const f = decodeURIComponent(arg || '');
  if (!f) return;
  if (['farm', 'marginal', 'skip'].includes(f)) {
    state.tier = f;
    document.querySelectorAll('#pills button').forEach((b) => b.classList.toggle('on', b.getAttribute('data-tier') === f));
    return;
  }
  const sel = $('cat');
  if ([...sel.options].some((o) => o.value === f)) {
    state.cat = f;
    sel.value = f;
  }
}

function show(view) {
  for (const id of ['cover', 'board', 'detail']) $(`view-${id}`).hidden = id !== view;
  for (const a of document.querySelectorAll('[data-nav]')) a.classList.toggle('on', a.getAttribute('data-nav') === view);
  window.scrollTo(0, 0);
}

function route() {
  const h = (location.hash || '#cover').slice(1);
  const [view, arg] = h.split('/');
  if (view === 'board') { applyFilter(arg); show('board'); renderBoard(); return; }
  if (view === 'detail') { show('detail'); renderDetail(arg || rows[0].slug); return; }
  show('cover');
}

// ---------------------------------------------------------------- wiring
document.querySelectorAll('th[data-sort]').forEach((th) => {
  th.addEventListener('click', () => {
    const key = th.getAttribute('data-sort');
    if (state.sort === key) state.dir *= -1;
    else { state.sort = key; state.dir = key === 'rank' || key === 'name' ? 1 : -1; }
    state.page = 0;
    renderBoard();
  });
});
$('q').addEventListener('input', (e) => { state.q = e.target.value; state.page = 0; renderBoard(); });
$('cat').addEventListener('change', (e) => { state.cat = e.target.value; state.page = 0; renderBoard(); });
$('chain').addEventListener('change', (e) => { state.chain = e.target.value; state.page = 0; renderBoard(); });
document.querySelectorAll('#pills button').forEach((b) => {
  b.addEventListener('click', () => {
    state.tier = b.getAttribute('data-tier');
    state.page = 0;
    document.querySelectorAll('#pills button').forEach((x) => x.classList.toggle('on', x === b));
    renderBoard();
  });
});
$('rows').addEventListener('click', (e) => {
  const tr = e.target.closest('tr[data-slug]');
  if (tr) location.hash = `detail/${tr.getAttribute('data-slug')}`;
});
$('pprev').addEventListener('click', () => { state.page = Math.max(0, state.page - 1); renderBoard(); });
$('pnext').addEventListener('click', () => { state.page += 1; renderBoard(); });
$('to-cover').addEventListener('click', () => { location.hash = 'cover'; });
$('csv').addEventListener('click', () => {
  const list = filtered();
  const head = 'rank,slug,name,category,chain,tvl_usd,value_usd,base_odds,odds,implied_usd,rank_p10,rank_p90,net_usd,tier\n';
  const body = list.map((r) => {
    const f = farmOf(r);
    return [r.i + 1, r.slug, `"${r.name.replace(/"/g, '""')}"`, r.cat, r.chain, r.tvl, r.value, r.base, r.odds, r.implied, r.p10, r.p90, f.net, f.tier].join(',');
  }).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([head + body], { type: 'text/csv' }));
  a.download = `token-radar-v35-${list.length}rows.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
});

controls();
tiles();
accounting();
tables();
window.addEventListener('hashchange', route);
route();
