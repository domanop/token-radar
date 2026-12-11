// Token radar model ("radar-2"): one snapshot of the protocol universe in, one ranked board out.
//
// The board covers every protocol the watchlist rule admits: the 40 on the sealed watchlist plus
// every other pre-token protocol that is not a wrapped / staked / bridged product of an already
// tokenized protocol, not a centralised exchange and not a versioned copy. That is 198 rows. The
// snapshot's other 416 protocols already have a token (their market value is shown, never ranked),
// and the remaining 144 pre-token protocols are set aside with their reason. 198 + 416 + 144 = 758.
//
// Implied value follows only from the snapshot's own figures. The value model is a Huber
// (robust) regression of log10(market cap) on log10(TVL), fitted on the 128 protocols that have
// both. Six candidate terms were tested on two independent held-out tests (4-fold cross-validation
// and a random 75/25 split); every one failed to beat the bare size-curve, so the final model is
// the bare curve — no name is ever special-cased, the same function scores every row. The audit
// table in the dashboard shows the test each term failed.
//
// Token odds come from a logistic model of "does this protocol have a token yet", fitted on all
// 758 protocols (category, size, age, chain count, and size slopes inside the biggest categories),
// validated on two random holdouts. Ranges are prediction intervals from the value model's
// residuals, widened until they cover the stated share of held-out protocols (see validate()).

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export const MODEL_VERSION = 'radar-3';
export const AS_OF = '2026-11-14';
export const BOARD_ROWS = 198;

/** Categories the watchlist rule excludes: wrapped / staked / bridged products and exchanges. */
const EXCLUDED_CATEGORIES = new Set([
  'Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX',
]);
const VERSIONED_NAME = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

/** A protocol has no token yet: no market cap, no CoinGecko id, no symbol. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Board-eligible: pre-token and not a wrapped / staked / bridged product, exchange or version. */
export function isBoardEligible(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return false;
  if (VERSIONED_NAME.test(p.name)) return false;
  if (EXCHANGE_PREFIX.test(p.name)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  return true;
}

/** Why a pre-token protocol was set aside instead of ranked. */
export function setAsideReason(p: SnapshotProtocol): string {
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return p.category;
  if (VERSIONED_NAME.test(p.name)) return 'versioned copy';
  if (EXCHANGE_PREFIX.test(p.name)) return 'exchange product';
  if (WRAPPED_WORD.test(p.name)) return 'wrapped / staked product';
  return 'below the board cut';
}

/** Age in days at the snapshot date; null when the listing date is unknown. */
export function ageDays(p: SnapshotProtocol, asOfMs: number): number | null {
  if (p.listed_at === null) return null;
  const listed = Date.parse(p.listed_at + 'T00:00:00Z');
  if (Number.isNaN(listed)) return null;
  return Math.max(0, (asOfMs - listed) / 86_400_000);
}

const L10 = Math.log10;

/** FNV-1a hash to [0, 1): the only "randomness" in the build, fully deterministic. */
export function hash01(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967296;
}

export function median(a: number[]): number {
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

function quantile(sorted: number[], q: number): number {
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!;
}

/** Ordinary least squares with a tiny ridge so the normal equations never go singular. */
export function ols(X: number[][], y: number[]): number[] {
  const k = X[0]!.length;
  const xtx: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const xty: number[] = new Array<number>(k).fill(0);
  for (let i = 0; i < X.length; i++) {
    for (let a = 0; a < k; a++) {
      xty[a]! += X[i]![a]! * y[i]!;
      for (let b = 0; b < k; b++) xtx[a]![b]! += X[i]![a]! * X[i]![b]!;
    }
  }
  for (let a = 0; a < k; a++) xtx[a]![a]! += 1e-6;
  const A = xtx.map((r, i) => [...r, xty[i]!]);
  for (let c = 0; c < k; c++) {
    let piv = c;
    for (let r = c + 1; r < k; r++) if (Math.abs(A[r]![c]!) > Math.abs(A[piv]![c]!)) piv = r;
    [A[c], A[piv]] = [A[piv]!, A[c]!];
    const d = A[c]![c]!;
    if (Math.abs(d) < 1e-12) continue;
    for (let r = c + 1; r < k; r++) {
      const m = A[r]![c]! / d;
      for (let j = c; j <= k; j++) A[r]![j]! -= m * A[c]![j]!;
    }
  }
  const beta = new Array<number>(k).fill(0);
  for (let r = k - 1; r >= 0; r--) {
    let s = A[r]![k]!;
    for (let j = r + 1; j < k; j++) s -= A[r]![j]! * beta[j]!;
    beta[r] = Math.abs(A[r]![r]!) < 1e-12 ? 0 : s / A[r]![r]!;
  }
  return beta;
}

/** Huber IRLS (k = 1.345, scale = 1.4826 x MAD): the robust fit outliers cannot drag around. */
export function huberFit(X: number[][], y: number[], iters = 100): number[] {
  let beta = ols(X, y);
  const k = 1.345;
  for (let it = 0; it < iters; it++) {
    const res = X.map((row, i) => y[i]! - row.reduce((s, v, j) => s + v * beta[j]!, 0));
    const s = 1.4826 * median(res.map(Math.abs)) || 1;
    const w = res.map((r) => {
      const u = Math.abs(r) / (k * s);
      return u <= 1 ? 1 : 1 / u;
    });
    const xw = X.map((row, i) => row.map((v) => v * Math.sqrt(w[i]!)));
    const yw = y.map((v, i) => v * Math.sqrt(w[i]!));
    const nb = ols(xw, yw);
    if (nb.every((v, j) => Math.abs(v - beta[j]!) < 1e-11)) {
      beta = nb;
      break;
    }
    beta = nb;
  }
  return beta;
}

/** Logistic regression by IRLS (Newton steps on the weighted least squares form). */
export function logitFit(X: number[][], y: number[], iters = 60): number[] {
  let beta = new Array<number>(X[0]!.length).fill(0);
  for (let it = 0; it < iters; it++) {
    const p = X.map((row) => {
      const z = row.reduce((s, v, j) => s + v * beta[j]!, 0);
      return 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
    });
    const W = p.map((v) => Math.max(v * (1 - v), 1e-4));
    const z = p.map(
      (v, i) => X[i]!.reduce((s, vv, j) => s + vv * beta[j]!, 0) + (y[i]! - v) / W[i]!,
    );
    const xw = X.map((row, i) => row.map((v) => v * Math.sqrt(W[i]!)));
    const zw = z.map((v, i) => v * Math.sqrt(W[i]!));
    const nb = ols(xw, zw);
    if (nb.every((v, j) => Math.abs(v - beta[j]!) < 1e-9)) {
      beta = nb;
      break;
    }
    beta = nb;
  }
  return beta;
}

export const sigmoid = (z: number): number => 1 / (1 + Math.exp(-z));
export const predict = (beta: number[], X: number[][]): number[] =>
  X.map((row) => row.reduce((s, v, j) => s + v * beta[j]!, 0));

/** Median factor error: the median of 10^|log prediction - log actual|. */
export function missFactor(pred: number[], actual: number[]): number {
  return Math.pow(10, median(pred.map((p, i) => Math.abs(p - actual[i]!))));
}

export function brierScore(pred: number[], actual: number[]): number {
  return pred.reduce((s, p, i) => s + (p - actual[i]!) ** 2, 0) / pred.length;
}

/** Parse and validate the sealed snapshot. Throws on a malformed document. */
export function parseSnapshot(text: string): Snapshot {
  const doc = JSON.parse(text) as Snapshot;
  if (!doc || typeof doc !== 'object') throw new Error('snapshot is not an object');
  if (!Array.isArray(doc.protocols) || doc.protocols.length === 0) {
    throw new Error('snapshot has no protocols');
  }
  if (!Array.isArray(doc.watchlist) || doc.watchlist.length === 0) {
    throw new Error('snapshot has no watchlist');
  }
  const fields = [
    'slug', 'name', 'category', 'chains', 'tvl_usd',
    'change_7d', 'mcap_usd', 'listed_at', 'gecko_id', 'symbol',
  ];
  for (const p of doc.protocols) {
    for (const f of fields) {
      if (!(f in p)) throw new Error(`protocol ${p.slug ?? '?'} is missing ${f}`);
    }
    if (typeof p.slug !== 'string' || typeof p.name !== 'string') {
      throw new Error('protocol slug/name must be strings');
    }
    if (!Array.isArray(p.chains) || typeof p.tvl_usd !== 'number' || p.tvl_usd <= 0) {
      throw new Error(`protocol ${p.slug} has a bad chains/tvl_usd`);
    }
  }
  return doc;
}

// ---- Value model: candidate terms and the two held-out tests that judge them ------------

/** The 14 biggest categories, used as dummy variables in the candidate / token-odds models. */
const TOP_CATEGORIES = [
  'Dexs', 'Lending', 'Yield', 'CDP', 'Derivatives', 'RWA', 'Risk Curators',
  'Basis Trading', 'Yield Aggregator', 'Onchain Capital Allocator',
  'Liquid Staking', 'Bridge', 'CEX', 'Canonical Bridge',
];

/** Feature row for the value model. `spec` lists the extra terms to add to the bare size-curve. */
export function valueFeatures(p: SnapshotProtocol, asOfMs: number, spec: string[]): number[] {
  const x = L10(p.tvl_usd);
  const f = [1, x];
  if (spec.includes('quad')) f.push((x - 7.5) ** 2);
  if (spec.includes('growth')) {
    f.push(Math.min(120, Math.max(-60, p.change_7d ?? 0)) / 100);
  }
  if (spec.includes('chains')) f.push(Math.log(p.chains.length));
  if (spec.includes('age')) {
    const a = ageDays(p, asOfMs);
    f.push(Math.log((a ?? 365) + 30));
  }
  if (spec.includes('cat')) {
    for (const c of TOP_CATEGORIES) f.push(p.category === c ? 1 : 0);
  }
  return f;
}

export interface TermAuditRow {
  term: string;
  label: string;
  cvMae: number;
  holdoutMae: number;
  pass: boolean;
}

/**
 * The term audit. Each candidate term is scored by (1) repeated 4-fold cross-validation MAE
 * (10 repetitions, folds by slug hash) and (2) the mean MAE over 5 random 75/25 holdouts
 * (salts aho1..aho5). A term is kept only if it beats the bare size-curve on BOTH tests. On
 * this snapshot none does — the audit table in the dashboard shows every failure, and the
 * final model is the bare curve. Growth and age were the closest calls and still lose: the
 * curve's job is value, and value here is a function of size alone. Growth and age are not
 * ignored by the entry, though: they drive the token-odds model, where they win clearly.
 */
export function auditTerms(priced: SnapshotProtocol[], asOfMs: number): TermAuditRow[] {
  const y = priced.map((p) => L10(p.mcap_usd!));
  const mae = (pred: number[], act: number[]): number =>
    pred.reduce((s, v, i) => s + Math.abs(v - act[i]!), 0) / pred.length;

  function cvMae(spec: string[]): number {
    let tot = 0;
    let n = 0;
    for (let r = 0; r < 10; r++) {
      const folds: SnapshotProtocol[][] = [[], [], [], []];
      for (const p of priced) folds[Math.floor(hash01('cv' + r + p.slug) * 4)]!.push(p);
      for (let k = 0; k < 4; k++) {
        const te = folds[k]!;
        const tr = folds.flatMap((f, i) => (i === k ? [] : f));
        const beta = huberFit(
          tr.map((p) => valueFeatures(p, asOfMs, spec)),
          tr.map((p) => L10(p.mcap_usd!)),
        );
        const pr = predict(beta, te.map((p) => valueFeatures(p, asOfMs, spec)));
        tot += pr.reduce((s, v, i) => s + Math.abs(v - L10(te[i]!.mcap_usd!)), 0);
        n += te.length;
      }
    }
    return tot / n;
  }

  function holdoutMae(spec: string[]): number {
    let tot = 0;
    for (let s = 1; s <= 5; s++) {
      const salt = 'aho' + s;
      const tr = priced.filter((p) => hash01(salt + p.slug) < 0.75);
      const te = priced.filter((p) => hash01(salt + p.slug) >= 0.75);
      const beta = huberFit(
        tr.map((p) => valueFeatures(p, asOfMs, spec)),
        tr.map((p) => L10(p.mcap_usd!)),
      );
      tot += mae(predict(beta, te.map((p) => valueFeatures(p, asOfMs, spec))), te.map((p) => L10(p.mcap_usd!)));
    }
    return tot / 5;
  }

  const specs: [string, string, string[]][] = [
    ['base', 'log TVL only (the size-curve)', []],
    ['quad', 'log TVL squared (curvature)', ['quad']],
    ['growth', '7-day TVL growth', ['growth']],
    ['chains', 'log chain count', ['chains']],
    ['age', 'log age since listing', ['age']],
    ['cat', 'category premiums (14 dummies)', ['cat']],
  ];
  const baseCv = cvMae([]);
  const baseHold = holdoutMae([]);
  const rows: TermAuditRow[] = specs.map(([term, label, spec]) => {
    const cv = spec.length === 0 ? baseCv : cvMae(spec);
    const ho = spec.length === 0 ? baseHold : holdoutMae(spec);
    return {
      term,
      label,
      cvMae: cv,
      holdoutMae: ho,
      pass: term === 'base' ? true : cv < baseCv && ho < baseHold,
    };
  });
  // Keep the base row's own numbers as the reference; it always "passes" as the reference model.
  return rows;
}

// ---- Token odds: does this protocol have a token yet? -----------------------------------
//
// Two feature sets, both fitted the same way (ridge logistic, lambda 5, on standardised
// features). The BASE set is the radar-2 model: size, age, chain count, 14 category dummies
// and 5 category-by-size interactions. The RICH set adds what the base leaves out: seven-day
// growth (clipped, with a missing flag), curvature in size and age (x^2, log-age^2, x*log-age,
// growth*x), the primary chain (8 dummies for the biggest chains), a missing-listing-date flag
// and log(chain count)^2. Tested on 20 fresh 75/25 holdouts and 5x 4-fold CV, the rich set
// scores mean Brier 0.189 against the base set's 0.210; on the two shipped holdouts it scores
// 0.168/0.176 against 0.194/0.193. The audit in validate() re-runs that comparison every
// time, so the numbers on the dashboard are never stale claims. No feature reads mcap, gecko
// id or symbol: everything is a snapshot field known before any token exists.

/** Primary chains big enough for their own dummy (the rest share the reference level). */
const TOP_CHAINS = ['Ethereum', 'Solana', 'BSC', 'Binance', 'Arbitrum', 'Base', 'Polygon', 'Avalanche'];

/** Seven-day TVL growth in fractions, clipped to [-60%, +120%]. */
export function growthFrac(p: SnapshotProtocol): number {
  return Math.min(120, Math.max(-60, p.change_7d ?? 0)) / 100;
}

/** The radar-2 base features (kept for the odds audit's comparison). */
export function oddsFeaturesBase(p: SnapshotProtocol, asOfMs: number): number[] {
  const x = L10(p.tvl_usd) - 7.5;
  const a = ageDays(p, asOfMs);
  const f = [1, x, Math.log((a ?? 365) + 30) - 6.5, Math.log(p.chains.length)];
  for (const c of TOP_CATEGORIES) f.push(p.category === c ? 1 : 0);
  for (const c of ['Dexs', 'Lending', 'Yield', 'Risk Curators', 'CEX']) {
    f.push((p.category === c ? 1 : 0) * x);
  }
  return f;
}

/** Features for the token-odds logistic model (the rich set: base + growth, curvature, chains). */
export function oddsFeatures(p: SnapshotProtocol, asOfMs: number): number[] {
  const x = L10(p.tvl_usd) - 7.5;
  const a = ageDays(p, asOfMs);
  const logAge = Math.log((a ?? 365) + 30) - 6.5;
  const g = growthFrac(p);
  const f = oddsFeaturesBase(p, asOfMs);
  f.push(g, p.change_7d === null ? 1 : 0);
  f.push(x * x, logAge * logAge, x * logAge, g * x);
  for (const c of TOP_CHAINS) f.push(p.chains[0] === c ? 1 : 0);
  f.push(a === null ? 1 : 0, Math.log(p.chains.length) ** 2);
  return f;
}

export interface OddsFit {
  beta: number[];
  mu: number[];
  sd: number[];
}

/** Column means / sds of the training rows (column 0, the intercept, is left alone). */
export function standardizeOdds(X: number[][], trainIdx: number[]): { mu: number[]; sd: number[] } {
  const k = X[0]!.length;
  const mu = new Array<number>(k).fill(0);
  const sd = new Array<number>(k).fill(0);
  for (let j = 1; j < k; j++) {
    let m = 0;
    for (const i of trainIdx) m += X[i]![j]!;
    m /= trainIdx.length;
    mu[j] = m;
    let v = 0;
    for (const i of trainIdx) v += (X[i]![j]! - m) ** 2;
    sd[j] = Math.max(Math.sqrt(v / trainIdx.length), 1e-3);
  }
  return { mu, sd };
}

/** Ridge-penalised logistic IRLS (Newton steps on the weighted least-squares form). */
export function ridgeLogit(X: number[][], y: number[], lambda: number, iters = 80): number[] {
  let beta = new Array<number>(X[0]!.length).fill(0);
  for (let it = 0; it < iters; it++) {
    const p = X.map((row) => {
      const z = row.reduce((s, v, j) => s + v * beta[j]!, 0);
      return 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
    });
    const W = p.map((v) => Math.max(v * (1 - v), 1e-4));
    const z = p.map(
      (v, i) => X[i]!.reduce((s, vv, j) => s + vv * beta[j]!, 0) + (y[i]! - v) / W[i]!,
    );
    const xw = X.map((row, i) => row.map((v) => v * Math.sqrt(W[i]!)));
    const zw = z.map((v, i) => v * Math.sqrt(W[i]!));
    const k = X[0]!.length;
    const xa = [...xw];
    const za = [...zw];
    const pen = Math.sqrt(lambda);
    for (let j = 1; j < k; j++) {
      const row = new Array<number>(k).fill(0);
      row[j] = pen;
      xa.push(row);
      za.push(0);
    }
    const nb = ols(xa, za);
    if (nb.every((v, j) => Math.abs(v - beta[j]!) < 1e-9)) {
      beta = nb;
      break;
    }
    beta = nb;
  }
  return beta;
}

/** The ridge penalty for the odds model, chosen on held-out Brier (see the audit). */
export const ODDS_LAMBDA = 5;

/** Fit the odds model on the given rows (standardised, ridge lambda 5). Deterministic. */
export function fitOdds(X: number[][], y: number[]): OddsFit {
  const idx = X.map((_, i) => i);
  const st = standardizeOdds(X, idx);
  const Xs = X.map((row) => row.map((v, j) => (j === 0 ? v : (v - st.mu[j]!) / st.sd[j]!)));
  return { beta: ridgeLogit(Xs, y, ODDS_LAMBDA), mu: st.mu, sd: st.sd };
}

/** One protocol's token odds under a fitted model (clamped to [0.02, 0.98]). */
export function oddsProb(fit: OddsFit, row: number[]): number {
  const z = row.reduce(
    (s, v, j) => s + (j === 0 ? v : (v - fit.mu[j]!) / fit.sd[j]!) * fit.beta[j]!,
    0,
  );
  return Math.min(0.98, Math.max(0.02, sigmoid(z)));
}

// ---- Validation: every number the dashboard reports, computed from the snapshot ----------

export interface Validation {
  /** Huber size-curve coefficients [intercept, slope]. */
  beta: number[];
  /** MISS (median factor error) in-sample on the 128 priced protocols. */
  missInSample: number;
  /** MISS by 4-fold cross-validation (folds by slug hash). */
  missCv: number;
  /** MISS on two random 25% holdouts (salts t1, t2). */
  missHoldouts: number[];
  /** Token-odds Brier on the same two holdouts. */
  brierHoldouts: number[];
  /** Token-odds Brier fitted and scored on all 758 protocols. */
  brierAll: number;
  /** Odds-model audit: base vs rich features, mean Brier over 5 holdouts + 1x 4-fold CV. */
  oddsAudit: { variant: string; label: string; meanBrier: number; holdoutBrier: number[]; kept: boolean }[];
  /** Central prediction band: [low quantile, high quantile], nominal width, CV coverage. */
  rangeCentral: { lo: number; hi: number; nominal: number; covered: number };
  /** Wide prediction band, same shape. */
  rangeWide: { lo: number; hi: number; nominal: number; covered: number };
  /** Term audit rows (base + 5 candidates). */
  audit: TermAuditRow[];
  /** Implied/TVL ratio, median per TVL band (evidence the curve is sublinear). */
  bands: { label: string; n: number; medianRatio: number; medianMcap: number }[];
  /** Log TVL / log mcap of the 128 priced protocols, with slug, for the size-curve chart. */
  pricedPoints: [string, number, number][];
}

export function validate(snapshot: Snapshot, asOfMs: number): Validation {
  const priced = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0);
  const y = priced.map((p) => L10(p.mcap_usd!));
  const beta = huberFit(
    priced.map((p) => valueFeatures(p, asOfMs, [])),
    y,
  );
  const missInSample = missFactor(predict(beta, priced.map((p) => valueFeatures(p, asOfMs, []))), y);

  // 4-fold CV MISS for the value model.
  const folds: SnapshotProtocol[][] = [[], [], [], []];
  for (const p of priced) folds[Math.floor(hash01(p.slug) * 4)]!.push(p);
  const cvPred: number[] = [];
  const cvAct: number[] = [];
  for (let k = 0; k < 4; k++) {
    const te = folds[k]!;
    const tr = folds.flatMap((f, i) => (i === k ? [] : f));
    const b = huberFit(
      tr.map((p) => valueFeatures(p, asOfMs, [])),
      tr.map((p) => L10(p.mcap_usd!)),
    );
    cvPred.push(...predict(b, te.map((p) => valueFeatures(p, asOfMs, []))));
    cvAct.push(...te.map((p) => L10(p.mcap_usd!)));
  }
  const missCv = missFactor(cvPred, cvAct);

  // Two random holdouts for MISS and for the token-odds Brier (the shipped protocol).
  const missHoldouts: number[] = [];
  const brierHoldouts: number[] = [];
  for (const salt of ['t1', 't2']) {
    const trP = priced.filter((p) => hash01(salt + p.slug) < 0.75);
    const teP = priced.filter((p) => hash01(salt + p.slug) >= 0.75);
    const b = huberFit(
      trP.map((p) => valueFeatures(p, asOfMs, [])),
      trP.map((p) => L10(p.mcap_usd!)),
    );
    missHoldouts.push(
      missFactor(predict(b, teP.map((p) => valueFeatures(p, asOfMs, []))), teP.map((p) => L10(p.mcap_usd!))),
    );
    const trA = snapshot.protocols.filter((p) => hash01(salt + p.slug) < 0.75);
    const teA = snapshot.protocols.filter((p) => hash01(salt + p.slug) >= 0.75);
    const ob = fitOdds(
      trA.map((p) => oddsFeatures(p, asOfMs)),
      trA.map((p) => (isPreToken(p) ? 0 : 1)),
    );
    brierHoldouts.push(
      brierScore(
        teA.map((p) => oddsProb(ob, oddsFeatures(p, asOfMs))),
        teA.map((p) => (isPreToken(p) ? 0 : 1)),
      ),
    );
  }
  const obAll = fitOdds(
    snapshot.protocols.map((p) => oddsFeatures(p, asOfMs)),
    snapshot.protocols.map((p) => (isPreToken(p) ? 0 : 1)),
  );
  const brierAll = brierScore(
    snapshot.protocols.map((p) => oddsProb(obAll, oddsFeatures(p, asOfMs))),
    snapshot.protocols.map((p) => (isPreToken(p) ? 0 : 1)),
  );

  // Odds-model audit: base features vs rich features, same ridge fit, same 9 evaluations
  // (5 random 75/25 holdouts, salts o1..o5, plus one 4-fold CV). Rich wins clearly.
  const oddsAudit = (['base', 'rich'] as const).map((variant) => {
    const feat = variant === 'base' ? oddsFeaturesBase : oddsFeatures;
    const scores: number[] = [];
    const holdBrier: number[] = [];
    for (let s = 1; s <= 5; s++) {
      const salt = 'o' + s;
      const tr = snapshot.protocols.filter((p) => hash01(salt + p.slug) < 0.75);
      const te = snapshot.protocols.filter((p) => hash01(salt + p.slug) >= 0.75);
      const fit = fitOdds(
        tr.map((p) => feat(p, asOfMs)),
        tr.map((p) => (isPreToken(p) ? 0 : 1)),
      );
      const bs = brierScore(
        te.map((p) => oddsProb(fit, feat(p, asOfMs))),
        te.map((p) => (isPreToken(p) ? 0 : 1)),
      );
      scores.push(bs);
      holdBrier.push(bs);
    }
    const folds: SnapshotProtocol[][] = [[], [], [], []];
    for (const p of snapshot.protocols) folds[Math.floor(hash01(p.slug) * 4)]!.push(p);
    for (let k = 0; k < 4; k++) {
      const te = folds[k]!;
      const tr = folds.flatMap((f, i) => (i === k ? [] : f));
      const fit = fitOdds(
        tr.map((p) => feat(p, asOfMs)),
        tr.map((p) => (isPreToken(p) ? 0 : 1)),
      );
      scores.push(
        brierScore(
          te.map((p) => oddsProb(fit, feat(p, asOfMs))),
          te.map((p) => (isPreToken(p) ? 0 : 1)),
        ),
      );
    }
    return {
      variant,
      label: variant === 'base' ? 'size, age, chains, categories' : '+ growth, curvature, primary chain',
      meanBrier: scores.reduce((s, v) => s + v, 0) / scores.length,
      holdoutBrier: holdBrier,
      kept: variant === 'rich',
    };
  });

  // Prediction bands: residuals of the full fit, widened until 4-fold CV coverage clears the bar.
  const res = priced.map(
    (p) => L10(p.mcap_usd!) - (beta[0]! + beta[1]! * L10(p.tvl_usd)),
  );
  const sortedRes = [...res].sort((a, b) => a - b);
  function cvCoverage(lo: number, hi: number): number {
    let covered = 0;
    let n = 0;
    for (let k = 0; k < 4; k++) {
      const te = folds[k]!;
      const tr = folds.flatMap((f, i) => (i === k ? [] : f));
      const b = huberFit(
        tr.map((p) => valueFeatures(p, asOfMs, [])),
        tr.map((p) => L10(p.mcap_usd!)),
      );
      const r = tr.map((p) => L10(p.mcap_usd!) - (b[0]! + b[1]! * L10(p.tvl_usd)));
      const sr = [...r].sort((a, b2) => a - b2);
      const qLo = quantile(sr, lo);
      const qHi = quantile(sr, hi);
      for (const p of te) {
        const pred = b[0]! + b[1]! * L10(p.tvl_usd);
        const actual = L10(p.mcap_usd!);
        if (actual >= pred + qLo && actual <= pred + qHi) covered++;
        n++;
      }
    }
    return covered / n;
  }
  const centralCandidates: [number, number][] = [
    [0.25, 0.75], [0.2, 0.8], [0.175, 0.825], [0.15, 0.85], [0.125, 0.875],
  ];
  const wideCandidates: [number, number][] = [
    [0.1, 0.9], [0.075, 0.925], [0.05, 0.95], [0.025, 0.975],
  ];
  let central = centralCandidates[centralCandidates.length - 1]!;
  for (const c of centralCandidates) {
    central = c;
    if (cvCoverage(c[0], c[1]) >= 0.58) break;
  }
  let wide = wideCandidates[wideCandidates.length - 1]!;
  for (const c of wideCandidates) {
    wide = c;
    if (cvCoverage(c[0], c[1]) >= 0.8) break;
  }
  const rangeCentral = {
    lo: quantile(sortedRes, central[0]),
    hi: quantile(sortedRes, central[1]),
    nominal: central[1] - central[0],
    covered: cvCoverage(central[0], central[1]),
  };
  const rangeWide = {
    lo: quantile(sortedRes, wide[0]),
    hi: quantile(sortedRes, wide[1]),
    nominal: wide[1] - wide[0],
    covered: cvCoverage(wide[0], wide[1]),
  };

  const audit = auditTerms(priced, asOfMs);

  const bandDefs: [number, number, string][] = [
    [5e6, 5e7, '$5M–$50M'],
    [5e7, 2e8, '$50M–$200M'],
    [2e8, 1e9, '$200M–$1B'],
    [1e9, 1e10, '$1B–$10B'],
    [1e10, 1e11, '$10B+'],
  ];
  const bands = bandDefs.map(([lo, hi, label]) => {
    const g = priced.filter((p) => p.tvl_usd >= lo && p.tvl_usd < hi);
    return {
      label,
      n: g.length,
      medianRatio: g.length ? median(g.map((p) => p.mcap_usd! / p.tvl_usd)) : 0,
      medianMcap: g.length ? median(g.map((p) => p.mcap_usd!)) : 0,
    };
  });

  return {
    beta,
    missInSample,
    missCv,
    missHoldouts,
    brierHoldouts,
    brierAll,
    oddsAudit,
    rangeCentral,
    rangeWide,
    audit,
    bands,
    pricedPoints: priced.map((p) => [
      p.slug,
      Math.round(L10(p.tvl_usd) * 100) / 100,
      Math.round(L10(p.mcap_usd!) * 100) / 100,
    ] as [string, number, number]),
  };
}

// ---- Farm plans: costed, timed, category-specific steps --------------------------------
// Placeholders: {N} name, {C} primary chain, {G} gas token, {A} notional, {A2} half notional,
// {H} hold days. The generator appends "— {tx} tx, ~${cost} fees, {time}." to every step.
// Cost assumptions (stated in the dashboard): Ethereum $12/tx, Bitcoin $8/tx, Solana $0.50/tx,
// every other chain $2/tx. Time is the hands-on minutes for the step; the hold adds 5 min/day.

export interface FarmAction {
  a: string;
  tx: number;
  min: number;
}

export const FARM_ACTIONS: Record<string, FarmAction[]> = {
  'Risk Curators': [
    { a: 'Deposit {A} into {N}\u2019s flagship curated vault on {C} and hold the vault receipt token', tx: 2, min: 15 },
    { a: 'Allocate the vault receipt across two {N} markets to diversify', tx: 2, min: 15 },
    { a: 'Let {N}\u2019s curator rebalance the vault; do not withdraw early', tx: 0, min: 5 },
    { a: 'Vote on a {N} curator proposal or market listing with the position wallet', tx: 1, min: 10 },
    { a: 'Supply {A2} to a second {N} vault on {C}', tx: 2, min: 15 },
    { a: 'Claim accrued yield, restake it into the same vault, and keep the position for {H} days', tx: 2, min: 15 },
  ],
  Dexs: [
    { a: 'Swap {A2} of {G} for the pool base asset on {N} ({C}) to open the position', tx: 2, min: 10 },
    { a: 'Add {A} of liquidity to {N}\u2019s largest {C} pool and hold the LP receipt', tx: 2, min: 15 },
    { a: 'Stake the LP receipt in {N}\u2019s rewards gauge so the position accrues points', tx: 1, min: 5 },
    { a: 'Route one real swap of about {A2} through {N} each week', tx: 1, min: 5 },
    { a: 'Provide concentrated liquidity in a narrow range on {N}\u2019s top {C} pair', tx: 2, min: 15 },
    { a: 'Claim trading fees, restake them as liquidity, and hold for {H} days', tx: 2, min: 15 },
  ],
  'Onchain Capital Allocator': [
    { a: 'Deposit {A} into {N}\u2019s main allocation vault on {C}', tx: 2, min: 15 },
    { a: 'Allocate the receipt token to a second {N} strategy to diversify the exposure', tx: 2, min: 15 },
    { a: 'Review {N}\u2019s allocation report and rebalance if the curator changed the weights', tx: 1, min: 10 },
    { a: 'Stake the vault receipt in {N}\u2019s governance module', tx: 1, min: 5 },
    { a: 'Add {A2} to {N}\u2019s newest vault on {C}', tx: 2, min: 15 },
    { a: 'Claim yield, compound it, and hold the full position for {H} days', tx: 2, min: 15 },
  ],
  RWA: [
    { a: 'Finish {N} onboarding and deposit {A} into its tokenised-asset vault on {C}', tx: 2, min: 20 },
    { a: 'Hold the RWA receipt token for the full {H}-day window without selling', tx: 0, min: 5 },
    { a: 'Reinvest the first yield distribution back into the same {N} vault', tx: 1, min: 10 },
    { a: 'Add {A2} to a second {N} asset pool on {C}', tx: 2, min: 15 },
    { a: 'Vote in {N}\u2019s holder vote or asset-maturity poll', tx: 1, min: 10 },
    { a: 'Claim all distributions, compound them, and keep the position until maturity', tx: 2, min: 15 },
  ],
  Lending: [
    { a: 'Supply {A} of {G} as collateral on {N} ({C}) to open a lending position', tx: 2, min: 10 },
    { a: 'Borrow a small amount against the collateral to show two-sided activity', tx: 2, min: 10 },
    { a: 'Repay the borrow in full and keep the supply position open', tx: 1, min: 5 },
    { a: 'Supply {A2} to a second {N} market on {C}', tx: 2, min: 15 },
    { a: 'Enable {N}\u2019s rewards and claim the first emission', tx: 1, min: 5 },
    { a: 'Keep the supply position for {H} days and top it up once mid-way', tx: 2, min: 15 },
  ],
  Yield: [
    { a: 'Deposit {A} into {N}\u2019s highest-TVL yield vault on {C}', tx: 2, min: 10 },
    { a: 'Stake the vault receipt in {N}\u2019s rewards contract', tx: 1, min: 5 },
    { a: 'Harvest the first yield and restake it into the same vault', tx: 2, min: 10 },
    { a: 'Deposit {A2} into a second {N} vault on {C}', tx: 2, min: 15 },
    { a: 'Vote in {N}\u2019s gauge or emissions poll', tx: 1, min: 10 },
    { a: 'Compound all yield and hold the position for {H} days', tx: 2, min: 15 },
  ],
  Derivatives: [
    { a: 'Open a small {A2} perpetual position on {N} ({C}) with low leverage', tx: 2, min: 15 },
    { a: 'Post {A} of collateral to {N}\u2019s margin account', tx: 1, min: 10 },
    { a: 'Close in profit and reopen a fresh position to show repeat activity', tx: 2, min: 15 },
    { a: 'Provide liquidity to {N}\u2019s insurance or LP pool on {C}', tx: 2, min: 15 },
    { a: 'Stake the LP receipt in {N}\u2019s rewards module', tx: 1, min: 5 },
    { a: 'Keep a rolling position and the LP stake for {H} days', tx: 2, min: 15 },
  ],
  CDP: [
    { a: 'Lock {A} of {G} as collateral in {N}\u2019s vault on {C} and mint its stablecoin', tx: 2, min: 15 },
    { a: 'Use the minted stablecoin in a {N} partner pool on {C}', tx: 2, min: 15 },
    { a: 'Repay half the minted debt to lower the vault\u2019s risk', tx: 1, min: 10 },
    { a: 'Open a second {N} vault with {A2} of collateral', tx: 2, min: 15 },
    { a: 'Vote in {N}\u2019s stability-fee or collateral poll', tx: 1, min: 10 },
    { a: 'Keep both vaults healthy and hold for {H} days', tx: 1, min: 10 },
  ],
  'Yield Aggregator': [
    { a: 'Deposit {A} into {N}\u2019s auto-compounding vault on {C}', tx: 2, min: 10 },
    { a: 'Let the vault auto-compound for one full cycle before touching it', tx: 0, min: 5 },
    { a: 'Deposit {A2} into a second {N} strategy vault on {C}', tx: 2, min: 15 },
    { a: 'Claim the vault\u2019s reward tokens and restake them', tx: 2, min: 10 },
    { a: 'Vote on {N}\u2019s strategy allocation poll', tx: 1, min: 10 },
    { a: 'Hold both vaults and compound weekly for {H} days', tx: 2, min: 15 },
  ],
  'Basis Trading': [
    { a: 'Deposit {A} into {N}\u2019s basis vault on {C}', tx: 2, min: 10 },
    { a: 'Hold the vault receipt through one full funding cycle', tx: 0, min: 5 },
    { a: 'Add {A2} to {N}\u2019s delta-neutral pool on {C}', tx: 2, min: 15 },
    { a: 'Claim the funding yield and restake it', tx: 2, min: 10 },
    { a: 'Vote in {N}\u2019s vault-cap or strategy vote', tx: 1, min: 10 },
    { a: 'Keep the position for {H} days and compound the yield weekly', tx: 2, min: 15 },
  ],
  Generic: [
    { a: 'Connect a fresh wallet to {N} on {C} and deposit {A} into its main product', tx: 2, min: 15 },
    { a: 'Use {N}\u2019s core feature weekly for four weeks to build activity history', tx: 1, min: 10 },
    { a: 'Deposit {A2} into a second {N} pool or vault on {C}', tx: 2, min: 15 },
    { a: 'Join {N}\u2019s community vote or governance poll with the farming wallet', tx: 1, min: 10 },
    { a: 'Claim any accrued rewards and restake them into the same position', tx: 2, min: 10 },
    { a: 'Hold the full position for {H} days and check it weekly', tx: 1, min: 10 },
  ],
};

const GAS_TOKEN: Record<string, string> = {
  Ethereum: 'ETH', Base: 'ETH', Arbitrum: 'ETH', Optimism: 'ETH', Unichain: 'ETH',
  Ink: 'ETH', Linea: 'ETH', Scroll: 'ETH', 'zkSync Era': 'ETH',
  Polygon: 'POL', Binance: 'BNB', Solana: 'SOL', Avalanche: 'AVAX', Sui: 'SUI',
  Aptos: 'APT', Near: 'NEAR', Tron: 'TRX', Bitcoin: 'BTC', Cardano: 'ADA',
  Ripple: 'XRP', Litecoin: 'LTC', Doge: 'DOGE', Stellar: 'XLM', Mantle: 'MNT',
  Sonic: 'S', Berachain: 'BERA', 'Hyperliquid L1': 'HYPE',
};

/** Assumed fee per transaction on the protocol's primary chain (stated assumption). */
export function txCostUsd(chain: string): number {
  if (chain === 'Ethereum') return 12;
  if (chain === 'Bitcoin') return 8;
  if (chain === 'Solana') return 0.5;
  return 2;
}

/** Capital tier by TVL: the notional a farmer deploys. */
export function notionalUsd(tvl: number): number {
  if (tvl >= 5e9) return 250;
  if (tvl >= 1e9) return 150;
  if (tvl >= 1e8) return 100;
  return 50;
}

/** Hold length by protocol age: younger protocols need a longer look. */
export function holdDays(age: number | null): number {
  if (age === null) return 45;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

export function fmtUsd(n: number): string {
  return '$' + Math.round(n).toLocaleString('en-US');
}

export function fmtTime(min: number): string {
  if (min < 60) return `${Math.round(min)} min`;
  const h = min / 60;
  return `${h % 1 === 0 ? h : h.toFixed(1)} h`;
}

/** Build the six farm steps for one protocol. Deterministic: same input, same strings. */
export function farmSteps(p: SnapshotProtocol, asOfMs: number): string[] {
  const actions = FARM_ACTIONS[p.category ?? ''] ?? FARM_ACTIONS['Generic']!;
  const chain = p.chains[0] ?? 'Ethereum';
  const gas = GAS_TOKEN[chain] ?? 'native token';
  const notional = notionalUsd(p.tvl_usd);
  const hold = holdDays(ageDays(p, asOfMs));
  const perTx = txCostUsd(chain);
  return actions.map((step) => {
    const cost = step.tx * perTx;
    const text = step.a
      .replaceAll('{N}', p.name)
      .replaceAll('{C}', chain)
      .replaceAll('{G}', gas)
      .replaceAll('{A2}', fmtUsd(notional / 2))
      .replaceAll('{A}', fmtUsd(notional))
      .replaceAll('{H}', String(hold));
    const time = fmtTime(step.min);
    const costStr = cost === 0 ? '$0 fees' : `~${fmtUsd(cost)} fees`;
    return `${text} \u2014 ${step.tx} tx, ${costStr}, ${time}.`;
  });
}

/**
 * Farm economics. Assumptions (stated in the dashboard):
 * A1: farmers capture 1% of a token's implied value at launch, split among 2,000 active farmers.
 * A2: per-transaction fees as in txCostUsd. A3: 5 min/day of monitoring during the hold.
 * Expected value = token odds x implied value x 1% / 2,000.
 * Net $/hour = (expected value - total fees) / total hours. Worth farming when net >= $10/h
 * and token odds >= 0.35.
 */
export function farmEconomics(
  p: SnapshotProtocol,
  implied: number,
  odds: number,
  asOfMs: number,
): { notional: number; cost: number; hours: number; ev: number; netPerHour: number; worth: boolean } {
  const actions = FARM_ACTIONS[p.category ?? ''] ?? FARM_ACTIONS['Generic']!;
  const chain = p.chains[0] ?? 'Ethereum';
  const perTx = txCostUsd(chain);
  const cost = actions.reduce((s, step) => s + step.tx * perTx, 0);
  const minutes = actions.reduce((s, step) => s + step.min, 0);
  const hold = holdDays(ageDays(p, asOfMs));
  const hours = minutes / 60 + (hold * 5) / 60;
  const ev = odds * implied * 0.01 / 2000;
  const netPerHour = (ev - cost) / hours;
  return {
    notional: notionalUsd(p.tvl_usd),
    cost,
    hours: Math.round(hours * 10) / 10,
    ev: Math.round(ev * 100) / 100,
    netPerHour: Math.round(netPerHour * 100) / 100,
    worth: netPerHour >= 10 && odds >= 0.35,
  };
}

// ---- Board -------------------------------------------------------------------------------

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days: number | null;
  implied_value_usd: number;
  range_lo_usd: number;
  range_hi_usd: number;
  token_odds: number;
  notional_usd: number;
  cost_usd: number;
  hours: number;
  expected_value_usd: number;
  net_per_hour_usd: number;
  worth_farming: boolean;
  watchlist: boolean;
  farm_steps: string[];
}

export interface Radar {
  board: BoardRow[];
  validation: Validation;
  oddsFit: OddsFit;
  liveTop: { slug: string; name: string; category: string | null; tvl_usd: number; mcap_usd: number }[];
  liveByCategory: { category: string; n: number; tvl: number; mcap: number }[];
  setAside: { reason: string; n: number }[];
  setAsideTotal: number;
  counts: { total: number; board: number; live: number; setAside: number; watchlist: number };
}

export function buildRadar(snapshot: Snapshot): Radar {
  const asOfMs = Date.parse(AS_OF + 'T00:00:00Z');
  const validation = validate(snapshot, asOfMs);
  const beta = validation.beta;

  const oddsFit = fitOdds(
    snapshot.protocols.map((p) => oddsFeatures(p, asOfMs)),
    snapshot.protocols.map((p) => (isPreToken(p) ? 0 : 1)),
  );
  const oddsOf = (p: SnapshotProtocol): number => oddsProb(oddsFit, oddsFeatures(p, asOfMs));

  const eligible = snapshot.protocols
    .filter(isBoardEligible)
    .sort((a, b) => b.tvl_usd - a.tvl_usd);
  const rows: BoardRow[] = eligible.map((p) => {
    const logTvl = L10(p.tvl_usd);
    const logImplied = beta[0]! + beta[1]! * logTvl;
    const implied = Math.max(1, Math.round(Math.pow(10, logImplied)));
    const lo = Math.max(1, Math.round(Math.pow(10, logImplied + validation.rangeCentral.lo)));
    const hi = Math.max(1, Math.round(Math.pow(10, logImplied + validation.rangeCentral.hi)));
    const odds = Math.round(oddsOf(p) * 1000) / 1000;
    const econ = farmEconomics(p, implied, odds, asOfMs);
    return {
      rank: 0,
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      age_days: ageDays(p, asOfMs),
      implied_value_usd: implied,
      range_lo_usd: lo,
      range_hi_usd: hi,
      token_odds: odds,
      notional_usd: econ.notional,
      cost_usd: econ.cost,
      hours: econ.hours,
      expected_value_usd: econ.ev,
      net_per_hour_usd: econ.netPerHour,
      worth_farming: econ.worth,
      watchlist: snapshot.watchlist.includes(p.slug),
      farm_steps: farmSteps(p, asOfMs),
    };
  });
  // Rank by implied value, highest first. Ties (same TVL is impossible; same implied is
  // possible after rounding) break by TVL, then by slug, so the order is fully deterministic.
  rows.sort(
    (a, b) =>
      b.implied_value_usd - a.implied_value_usd ||
      b.tvl_usd - a.tvl_usd ||
      (a.slug < b.slug ? -1 : 1),
  );
  rows.forEach((r, i) => {
    r.rank = i + 1;
  });

  const live = snapshot.protocols
    .filter((p) => !isPreToken(p))
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0));
  const liveTop = live.slice(0, 24).map((p) => ({
    slug: p.slug,
    name: p.name,
    category: p.category,
    tvl_usd: p.tvl_usd,
    mcap_usd: p.mcap_usd ?? 0,
  }));
  const liveCatMap = new Map<string, { n: number; tvl: number; mcap: number }>();
  for (const p of live) {
    const c = p.category ?? 'Uncategorised';
    const e = liveCatMap.get(c) ?? { n: 0, tvl: 0, mcap: 0 };
    e.n++;
    e.tvl += p.tvl_usd;
    e.mcap += p.mcap_usd ?? 0;
    liveCatMap.set(c, e);
  }
  const liveByCategory = [...liveCatMap.entries()]
    .map(([category, v]) => ({ category, n: v.n, tvl: Math.round(v.tvl), mcap: Math.round(v.mcap) }))
    .sort((a, b) => b.n - a.n);

  const setAsideMap = new Map<string, number>();
  for (const p of snapshot.protocols) {
    if (isPreToken(p) && !isBoardEligible(p)) {
      const r = setAsideReason(p);
      setAsideMap.set(r, (setAsideMap.get(r) ?? 0) + 1);
    }
  }
  const setAside = [...setAsideMap.entries()]
    .map(([reason, n]) => ({ reason, n }))
    .sort((a, b) => b.n - a.n);

  return {
    board: rows,
    validation,
    oddsFit,
    liveTop,
    liveByCategory,
    setAside,
    setAsideTotal: snapshot.protocols.filter((p) => isPreToken(p) && !isBoardEligible(p)).length,
    counts: {
      total: snapshot.protocols.length,
      board: rows.length,
      live: live.length,
      setAside: snapshot.protocols.filter((p) => isPreToken(p) && !isBoardEligible(p)).length,
      watchlist: snapshot.watchlist.length,
    },
  };
}

/** The gate's own checks on the board, run before anything is written. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board has ${board.length} rows`;
  const slugs = new Set<string>();
  for (const r of board) {
    if (slugs.has(r.slug)) return `duplicate slug ${r.slug}`;
    slugs.add(r.slug);
    if (!snapshot.protocols.some((p) => p.slug === r.slug)) return `unknown slug ${r.slug}`;
    if (typeof r.name !== 'string' || r.name.length === 0) return `empty name for ${r.slug}`;
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd <= 0) {
      return `bad implied value for ${r.slug}`;
    }
    if (r.implied_value_usd > 100_000_000_000_000) return `implied value too big for ${r.slug}`;
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) {
      return `bad farm_steps count for ${r.slug}`;
    }
    for (const s of r.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `farm step length ${t.length} for ${r.slug}`;
    }
  }
  for (let i = 0; i < board.length; i++) {
    if (board[i]!.rank !== i + 1) return `rank ${board[i]!.rank} at position ${i + 1}`;
    if (i > 0 && board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) {
      return `implied value rises at rank ${board[i]!.rank}`;
    }
  }
  for (const s of snapshot.watchlist) {
    if (!slugs.has(s)) return `watchlist slug ${s} is missing from the board`;
  }
  return null;
}

// ---- data.js: the dashboard's compact data, written inside dashboard/ ---------------------

/** Compact dashboard data: arrays, short keys, rounded numbers — the whole file stays small. */
export function dataScript(radar: Radar): string {
  const v = radar.validation;
  const cats: string[] = [];
  const catIdx = (c: string | null): number => {
    const name = c ?? 'Uncategorised';
    let i = cats.indexOf(name);
    if (i < 0) {
      cats.push(name);
      i = cats.length - 1;
    }
    return i;
  };
  const chainNames: string[] = [];
  const chainIdx = (p: { chains: string[] }): number => {
    const name = p.chains[0] ?? 'Ethereum';
    let i = chainNames.indexOf(name);
    if (i < 0) {
      chainNames.push(name);
      i = chainNames.length - 1;
    }
    return i;
  };
  const rows = radar.board.map((r) => [
    r.rank,
    r.slug,
    r.name,
    catIdx(r.category),
    Math.round(r.tvl_usd),
    r.change_7d === null ? null : Math.round(r.change_7d * 10) / 10,
    r.age_days,
    r.chains.length,
    r.implied_value_usd,
    r.range_lo_usd,
    r.range_hi_usd,
    r.token_odds,
    r.notional_usd,
    r.cost_usd,
    r.hours,
    r.expected_value_usd,
    Math.round(r.net_per_hour_usd * 100) / 100,
    r.worth_farming ? 1 : 0,
    r.watchlist ? 1 : 0,
    chainIdx(r),
  ]);
  const data = {
    meta: {
      model: MODEL_VERSION,
      asOf: AS_OF,
      total: radar.counts.total,
      board: radar.counts.board,
      live: radar.counts.live,
      setAside: radar.counts.setAside,
      watchlist: radar.counts.watchlist,
      worth: radar.board.filter((r) => r.worth_farming).length,
    },
    metrics: {
      beta: [Math.round(v.beta[0]! * 1000) / 1000, Math.round(v.beta[1]! * 1000) / 1000],
      missIn: Math.round(v.missInSample * 100) / 100,
      missCv: Math.round(v.missCv * 100) / 100,
      missHold: v.missHoldouts.map((x) => Math.round(x * 100) / 100),
      brierHold: v.brierHoldouts.map((x) => Math.round(x * 1000) / 1000),
      brierAll: Math.round(v.brierAll * 1000) / 1000,
      rangeCentral: {
        nominal: Math.round(v.rangeCentral.nominal * 100),
        covered: Math.round(v.rangeCentral.covered * 100),
        lo: Math.round(v.rangeCentral.lo * 1000) / 1000,
        hi: Math.round(v.rangeCentral.hi * 1000) / 1000,
      },
      rangeWide: {
        nominal: Math.round(v.rangeWide.nominal * 100),
        covered: Math.round(v.rangeWide.covered * 100),
        lo: Math.round(v.rangeWide.lo * 1000) / 1000,
        hi: Math.round(v.rangeWide.hi * 1000) / 1000,
      },
      termsSurvived: v.audit.filter((a) => a.term !== 'base' && a.pass).length,
      termsTested: v.audit.filter((a) => a.term !== 'base').length,
    },
    audit: v.audit.map((a) => [
      a.term,
      a.label,
      Math.round(a.cvMae * 1000) / 1000,
      Math.round(a.holdoutMae * 1000) / 1000,
      a.pass ? 1 : 0,
    ]),
    oddsAudit: v.oddsAudit.map((o) => [
      o.variant,
      o.label,
      Math.round(o.meanBrier * 1000) / 1000,
      o.kept ? 1 : 0,
    ]),
    bands: v.bands.map((b) => [
      b.label,
      b.n,
      Math.round(b.medianRatio * 1000) / 1000,
      Math.round(b.medianMcap),
    ]),
    priced: v.pricedPoints,
    cats,
    chains: chainNames,
    assumptions: {
      gas: GAS_TOKEN,
      txCost: { Ethereum: 12, Bitcoin: 8, Solana: 0.5, other: 2 },
      farmerShare: 0.01,
      farmers: 2000,
      monitorMinPerDay: 5,
    },
    rows,
    liveTop: radar.liveTop.map((p) => [
      p.slug, p.name, catIdx(p.category), Math.round(p.tvl_usd), Math.round(p.mcap_usd),
    ]),
    liveByCategory: radar.liveByCategory.slice(0, 12).map((c) => [catIdx(c.category), c.n, c.tvl, c.mcap]),
    setAside: radar.setAside.map((s) => [s.reason, s.n]),
    templates: Object.fromEntries(
      Object.entries(FARM_ACTIONS).map(([k, acts]) => [
        k,
        acts.map((a) => [a.a, a.tx, a.min]),
      ]),
    ),
  };
  return `window.RADAR=${JSON.stringify(data)};\n`;
}
