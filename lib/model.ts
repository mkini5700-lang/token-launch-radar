// The token radar's model, radar-2: one snapshot of the protocol universe in, one ranked board out.
//
// The board ranks every protocol in the snapshot that is rankable — pre-token, not an exchange, not a
// versioned pool of another protocol — so no launch candidate the snapshot carries is left out. The
// watchlist is the floor, never the ceiling: all 40 watchlist slugs are ranked, plus every other
// rankable protocol the snapshot holds. Live-token protocols are kept apart and shown with the
// market's own values, never mixed into the ranked board.
//
// Implied value follows only from the snapshot's own figures, never from a protocol's name:
//
//   base         = tvl_usd x BASE_MULTIPLE
//   growth       = clamp(change_7d, -60, 120) per cent
//   growthMult   = 1 + (growth / 100) x GROWTH_WEIGHT
//   maturity     = 0.55 + min(age_days, 1460) / 1460 x 0.45   (age_days unknown: 365)
//   breadthMult  = 1 + 0.04 x min(chains, 5)
//   confidence   = 0.97 when change_7d is unknown, else 1
//   implied      = max(1, round(base x growthMult x maturity x breadthMult x confidence))
//
// Growth earns more weight than in the house model because a protocol still compounding a week
// before the snapshot is the one whose launch would price on momentum; maturity's floor is lower
// because a young protocol that already holds TVL is exactly the launch the radar exists to catch.
// Breadth rewards protocols live on several chains — a launch there reaches more farmers — and a
// missing weekly change is a small discount, not a guess. The same function scores every row.
//
// How this file is organised: the snapshot types and the model constants first; then the five
// multipliers, each its own function so the dashboard can mirror them one by one; then the
// rankability rules; then board construction; then the farm plan; then the live-token set; then
// snapshot parsing and the board gate. Nothing here reads a protocol's name to decide its score.

/** One protocol entry from the sealed snapshot: the ten fields the input carries. */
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

/** The model's constants, as the dashboard states them. */
export interface ModelConstants {
  base_multiple: number;
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  breadth_per_chain: number;
  breadth_max_chains: number;
  unknown_change_discount: number;
}

/**
 * The radar-2 constants. They are data, not code paths: change a number here and the whole board,
 * the dashboard's model panel and the page's recomputation move together, because every one of them
 * reads this same object.
 */
export const MODEL: ModelConstants = {
  base_multiple: 0.25,
  growth_weight: 0.65,
  growth_floor: -60,
  growth_cap: 120,
  maturity_floor: 0.55,
  maturity_range: 0.45,
  maturity_days: 1460,
  unknown_age_days: 365,
  breadth_per_chain: 0.04,
  breadth_max_chains: 5,
  unknown_change_discount: 0.97,
};

/** The model's version label: the dashboard names it. */
export const MODEL_VERSION = 'radar-2';

/** How many live-token protocols the Live token view carries, by market cap. */
export const LIVE_ROWS = 24;

/** One protocol's score: the implied value and every multiplier that produced it. */
export interface ImpliedScore {
  implied: number;
  growthPct: number;
  growthMult: number;
  maturityMult: number;
  breadthMult: number;
  confidenceMult: number;
  age: number | null;
}

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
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
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  model: {
    base_multiple: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    breadth_multiplier: number;
    confidence_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

/** The dashboard's compact view of one row; the page rebuilds the farm plan from it. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  breadth_multiplier: number;
  confidence_multiplier: number;
  watchlist: boolean;
}

/** A live-token protocol: it already trades, so the board shows the market's own value. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** Everything the dashboard needs: the board, the live set, and the model it runs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  rows: RadarRow[];
  live: LiveRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

// ---------------------------------------------------------------- helpers

const DAY_MS = 86_400_000;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** A number rounded to four decimals, for the multipliers the board reports. */
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** Whole days from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

// ---------------------------------------------------------------- the five multipliers

/**
 * The weekly growth the model credits, clamped to the model's floor and cap. An unknown weekly
 * change counts as zero growth here; the discount for not knowing is applied separately, by the
 * confidence multiplier, so a missing figure is never silently read as a flat week.
 */
export function clampGrowth(change7d: number | null, model: ModelConstants): number {
  const raw = finite(change7d, 0);
  return Math.min(model.growth_cap, Math.max(model.growth_floor, raw));
}

/** The growth multiplier: 1 plus the clamped weekly growth, weighted. */
export function growthMultiplier(growthPct: number, model: ModelConstants): number {
  return 1 + (growthPct / 100) * model.growth_weight;
}

/**
 * The maturity multiplier: the floor plus the age's share of the model's day range, capped at the
 * range. An unknown age is scored at the model's unknown-age days, so an unlisted protocol is
 * neither treated as newborn nor as ancient.
 */
export function maturityMultiplier(age: number | null, model: ModelConstants): number {
  const ageForModel = age ?? model.unknown_age_days;
  const capped = Math.min(Math.max(ageForModel, 0), model.maturity_days);
  return model.maturity_floor + (capped / model.maturity_days) * model.maturity_range;
}

/** The breadth multiplier: a little more for each chain, up to the model's chain cap. */
export function breadthMultiplier(chainCount: number, model: ModelConstants): number {
  return 1 + model.breadth_per_chain * Math.min(chainCount, model.breadth_max_chains);
}

/** The confidence multiplier: a small discount when the weekly change is unknown, else 1. */
export function confidenceMultiplier(change7d: number | null, model: ModelConstants): number {
  return change7d === null ? model.unknown_change_discount : 1;
}

/**
 * The five multipliers and the implied value one protocol gets under `model`, scored in the same
 * order the dashboard's model panel states them: growth, maturity, breadth, confidence, then the
 * base value they multiply.
 */
export function impliedValue(protocol: SnapshotProtocol, asOf: string, model: ModelConstants): ImpliedScore {
  const age = ageDays(asOf, protocol.listed_at);
  const growthPct = clampGrowth(protocol.change_7d, model);
  const growthMult = growthMultiplier(growthPct, model);
  const maturityMult = maturityMultiplier(age, model);
  const breadthMult = breadthMultiplier(protocol.chains.length, model);
  const confidenceMult = confidenceMultiplier(protocol.change_7d, model);
  const base = protocol.tvl_usd * model.base_multiple;
  const implied = Math.max(1, Math.round(base * growthMult * maturityMult * breadthMult * confidenceMult));
  return { implied, growthPct, growthMult, maturityMult, breadthMult, confidenceMult, age };
}

// ---------------------------------------------------------------- rankability

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Whether a protocol is one the board may rank: pre-token, not an exchange, not a versioned pool. */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && p.category !== 'CEX' && !VERSIONED.test(p.name);
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/**
 * The protocols the board ranks. The watchlist is the floor: every slug it names is ranked, even
 * one the rankability rule would otherwise leave out. Then the full radar: every other rankable
 * protocol the snapshot carries, at any TVL. A launch candidate above the watchlist floor is still
 * a candidate; the floor never cuts the board.
 */
function collectCandidates(snapshot: Snapshot): SnapshotProtocol[] {
  const index = bySlug(snapshot.protocols);
  const chosen = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  for (const p of snapshot.protocols) {
    if (!chosen.has(p.slug) && isRankable(p)) chosen.set(p.slug, p);
  }
  return [...chosen.values()];
}

/** One scored candidate: the protocol and the score the model gave it. */
interface ScoredCandidate {
  p: SnapshotProtocol;
  score: ImpliedScore;
}

/** The candidates scored, strongest implied value first, ties broken by slug. */
function scoreCandidates(candidates: SnapshotProtocol[], snapshot: Snapshot, model: ModelConstants): ScoredCandidate[] {
  const scored: ScoredCandidate[] = candidates.map((p) => ({ p, score: impliedValue(p, snapshot.as_of, model) }));
  scored.sort((a, b) => b.score.implied - a.score.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored;
}

/** One scored candidate as a board row, with its rank and its seven-step farm plan. */
function toBoardRow(s: ScoredCandidate, rank: number, model: ModelConstants): BoardRow {
  const p = s.p;
  const v = s.score;
  return {
    rank,
    slug: p.slug,
    name: p.name,
    category: p.category,
    chains: p.chains,
    tvl_usd: p.tvl_usd,
    change_7d: p.change_7d,
    mcap_usd: p.mcap_usd,
    listed_at: p.listed_at,
    gecko_id: p.gecko_id,
    symbol: p.symbol,
    token_status: 'pre-token',
    age_days: v.age,
    implied_value_usd: v.implied,
    model: {
      base_multiple: model.base_multiple,
      growth_pct: v.growthPct,
      growth_multiplier: round4(v.growthMult),
      maturity_multiplier: round4(v.maturityMult),
      breadth_multiplier: round4(v.breadthMult),
      confidence_multiplier: round4(v.confidenceMult),
      age_days: v.age,
    },
    farm_steps: farmSteps(p, v.age).map(stepText),
  };
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const scored = scoreCandidates(collectCandidates(snapshot), snapshot, model);
  return scored.map((s, i) => toBoardRow(s, i + 1, model));
}

// ---------------------------------------------------------------- the farm plan

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** How often to check back, from the protocol's age: young protocols change faster. */
function checkCadence(age: number | null): string {
  if (age === null || age < 365) return 'every two weeks';
  return 'once a month';
}

/**
 * The category's one action, in the words a farmer can follow. The branches are tried in order
 * and the first match wins, so a protocol whose category names two kinds of work gets the first
 * kind's action; the fallback at the end covers every category the snapshot carries.
 */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain} and keep the position open.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return `Provide $${capital} of liquidity to ${name}'s main pool on ${chain} and keep the position open.`;
  if (c.includes('bridge')) return `Bridge $${capital} of USDC to ${chain} through ${name} and use the bridged funds in its app.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Deposit $${capital} of USDC as margin on ${name} and open one small hedge.`;
  if (c.includes('prediction')) return `Fund $${capital} and place one market position on ${name}.`;
  if (c.includes('curator') || c.includes('allocator')) return `Deposit $${capital} into a ${name} vault on ${chain} and keep the shares.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}.`;
  if (c.includes('rwa')) return `Mint $${capital} of the protocol's yield asset on ${chain} and hold it.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy.`;
  if (c.includes('farm')) return `Deposit $${capital} of USDC into ${name}'s farm on ${chain} and keep the position open.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/** The fee of a bridge or a deposit, from the capital at stake: bigger positions pay more gas. */
function feeFor(capital: number, big: number, small: number): number {
  return capital >= 150 ? big : small;
}

/** Step 1: start clean, with a wallet that holds only the farming funds. */
function stepFreshWallet(): FarmStep {
  return {
    text: `Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.`,
    cost: 'under $3 of gas for the first transaction',
    time: '5 minutes',
  };
}

/** Step 2: move the capital onto the protocol's chain and check it arrived. */
function stepBridge(capital: number, chain: string): FarmStep {
  return {
    text: `Bridge $${capital} of USDC to ${chain} from an exchange or a bridge you already trust, and check the amount arrived before you deposit.`,
    cost: `about $${feeFor(capital, 6, 3)} of bridge and gas fees`,
    time: '15 minutes',
  };
}

/** Step 3: take the position itself, on the protocol's own terms. */
function stepPosition(p: SnapshotProtocol, capital: number, chain: string): FarmStep {
  const extraChains = p.chains.length > 1 ? ` It also runs on ${p.chains.slice(1, 3).join(' and ')}. ` : '';
  return {
    text: actionFor(p, capital, chain) + extraChains,
    cost: `$${capital} of capital and about $${feeFor(capital, 8, 4)} of gas`,
    time: '15 minutes to set up',
  };
}

/** Step 4: keep qualifying, once a week, so the activity is not a one-off. */
function stepWeekly(): FarmStep {
  return {
    text: `Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote, and keep the position open between them.`,
    cost: 'about $2 of gas a week',
    time: '10 minutes a week',
  };
}

/** Step 5: hold long enough for the activity to be counted in more than one snapshot. */
function stepHold(capital: number, hold: number): FarmStep {
  return {
    text: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot.`,
    cost: `the $${capital} stays in the position`,
    time: `${hold} days`,
  };
}

/** Step 6: check the protocol's own rewards page, and claim only from its own link. */
function stepCheck(cadence: string): FarmStep {
  return {
    text: `Check the protocol's own points or rewards page ${cadence}, and claim only from the link it publishes — never from a message or a search result.`,
    cost: 'no fee to check, and never pay to claim',
    time: '10 minutes a check',
  };
}

/** Step 7: log everything, then plan the exit before the launch is announced. */
function stepExit(): FarmStep {
  return {
    text: `Write the wallet, the dates and every transaction in a farm log, then plan the exit: unwind half the position after a launch is announced and the rest once the claim is in.`,
    cost: 'nothing but the log',
    time: '10 minutes',
  };
}

/**
 * A protocol's farm plan: seven steps, each an action with a cost and a time. The plan is derived
 * from the protocol's own record (category, chains, TVL, age), never from a hand-written list of
 * names. The extra step against the house plan is the exit: a farm that never unwinds is a
 * position, not a plan.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const cadence = checkCadence(age);
  return [
    stepFreshWallet(),
    stepBridge(capital, chain),
    stepPosition(p, capital, chain),
    stepWeekly(),
    stepHold(capital, hold),
    stepCheck(cadence),
    stepExit(),
  ];
}

// ---------------------------------------------------------------- the live-token set

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

// ---------------------------------------------------------------- the dashboard view

/** A board row's compact form for data.js, with the farm plan generated in the page. */
export function radarRow(row: BoardRow, watchlist: Set<string>): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    breadth_multiplier: row.model.breadth_multiplier,
    confidence_multiplier: row.model.confidence_multiplier,
    watchlist: watchlist.has(row.slug),
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    rows: board.map((r) => radarRow(r, new Set(snapshot.watchlist))),
    live,
  };
  return { board, radar };
}

// ---------------------------------------------------------------- snapshot parsing

/** A string field, or null when the record carries anything else. */
function asString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

/** A finite number field, or null when the record carries anything else. */
function asFiniteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** A list of strings, dropping anything that is not one. */
function asStringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((c): c is string => typeof c === 'string') : [];
}

/** The snapshot's top-level fields, refused unless they are the shape the model scores. */
function parseSnapshotHead(o: Record<string, unknown>): { as_of: string; source: string; floor_usd: number } {
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd };
}

/** One protocol record out of the snapshot's array, with its fields coerced to the model's types. */
function parseProtocolRecord(v: unknown, i: number): SnapshotProtocol {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
  const p = v as Record<string, unknown>;
  if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
    throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
  }
  return {
    slug: p.slug,
    name: p.name,
    category: asString(p.category),
    chains: asStringList(p.chains),
    tvl_usd: p.tvl_usd,
    change_7d: asFiniteNumber(p.change_7d),
    mcap_usd: asFiniteNumber(p.mcap_usd),
    listed_at: asString(p.listed_at),
    gecko_id: asString(p.gecko_id),
    symbol: asString(p.symbol),
  };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  const head = parseSnapshotHead(o);
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => parseProtocolRecord(v, i));
  return {
    as_of: head.as_of,
    source: head.source,
    floor_usd: head.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

// ---------------------------------------------------------------- the board gate

/** The watchlist slugs the board misses, if any. */
function missingWatchlist(board: BoardRow[], snapshot: Snapshot): string[] {
  const slugs = new Set(board.map((r) => r.slug));
  return snapshot.watchlist.filter((s) => !slugs.has(s));
}

/** Why the ranks are not 1..n in order, or null when they are. */
function rankIssue(board: BoardRow[]): string | null {
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  return null;
}

/** Why one row's farm plan or implied value is not one the gate takes, or null. */
function rowIssue(r: BoardRow): string | null {
  const steps = r.farm_steps;
  if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
  for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
  if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  if (r.implied_value_usd > 100_000_000_000_000) return `${r.slug} has implied value past the gate's cap`;
  return null;
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const missing = missingWatchlist(board, snapshot);
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = rankIssue(board);
  if (ranks !== null) return ranks;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const issue = rowIssue(r);
    if (issue !== null) return issue;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
