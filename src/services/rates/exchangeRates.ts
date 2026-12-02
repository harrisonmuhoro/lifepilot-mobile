import type { SQLiteDatabase } from 'expo-sqlite';
import { logger } from '../../utils/logger';

const TAG = 'ExchangeRates';

/**
 * Exchange rates for KES-equivalent ESTIMATES only.
 *
 * Product rule: real totals are always per-currency and never combined.
 * This module powers a clearly-labeled "≈ KES" estimate on the finance
 * dashboard so users can gauge overall position. Estimates never feed
 * budgets, summaries, or any persisted financial figure.
 *
 * Rates come from open.er-api.com (free, no API key, USD base). The
 * last successful fetch is cached in SQLite so estimates keep working
 * offline; a stale cache is used when the network is unavailable.
 */

export const RATES_URL = 'https://open.er-api.com/v6/latest/USD';
export const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // refresh daily

export interface ExchangeRates {
  /** Base currency of the provider payload (always 'USD' today). */
  base: string;
  /** ISO currency code → units per 1 base unit. */
  rates: Record<string, number>;
  /** ISO-8601 timestamp of the provider's rate date or fetch time. */
  fetchedAt: string;
}

interface RatesCacheRow {
  base_currency: string;
  rates_json: string;
  fetched_at: string;
}

const isPositiveFinite = (n: unknown): n is number =>
  typeof n === 'number' && Number.isFinite(n) && n > 0;

/**
 * KES per 1 unit of `currency`, derived from a USD-base rates map:
 * rate(C→KES) = rates.KES / rates[C]. Returns null for unknown,
 * malformed, or missing currencies — callers hide the estimate.
 */
export const kesRateFor = (
  currency: string | null,
  rates: Record<string, number>
): number | null => {
  if (!currency) return null;
  const code = currency.toUpperCase();
  if (code === 'KES') return 1;
  const kes = rates['KES'];
  const unit = rates[code];
  if (!isPositiveFinite(kes) || !isPositiveFinite(unit)) return null;
  return kes / unit;
};

/** Converts integer minor units to KES minor units for display. */
export const toKesMinorEstimate = (amountMinor: number, rate: number): number =>
  Math.round(amountMinor * rate);

interface FetchResponse {
  result?: string;
  rates?: Record<string, unknown>;
  time_last_update_utc?: string;
}

type FetchImpl = (url: string) => Promise<{ json(): Promise<unknown> }>;

/**
 * Fetches the latest USD-base rates. Throws on network failure or an
 * unexpected payload shape — callers decide whether to fall back to
 * the cached copy.
 */
export const fetchExchangeRates = async (
  fetchImpl: FetchImpl = fetch as unknown as FetchImpl
): Promise<ExchangeRates> => {
  const res = await fetchImpl(RATES_URL);
  const body = (await res.json()) as FetchResponse;
  if (body.result !== 'success' || typeof body.rates !== 'object') {
    throw new Error('Exchange rate provider returned an invalid payload');
  }
  const rates: Record<string, number> = {};
  for (const [code, value] of Object.entries(body.rates)) {
    if (isPositiveFinite(value)) rates[code.toUpperCase()] = value;
  }
  if (!isPositiveFinite(rates['KES'])) {
    throw new Error('Exchange rate payload missing KES rate');
  }
  return {
    base: 'USD',
    rates,
    fetchedAt: body.time_last_update_utc ?? new Date().toISOString(),
  };
};

export const loadCachedRates = async (
  db: SQLiteDatabase
): Promise<ExchangeRates | null> => {
  try {
    const row = await db.getFirstAsync<RatesCacheRow>(
      'SELECT base_currency, rates_json, fetched_at FROM exchange_rates_cache WHERE id = 1;'
    );
    if (!row) return null;
    const rates = JSON.parse(row.rates_json) as Record<string, unknown>;
    const clean: Record<string, number> = {};
    for (const [code, value] of Object.entries(rates)) {
      if (isPositiveFinite(value)) clean[code] = value;
    }
    return { base: row.base_currency, rates: clean, fetchedAt: row.fetched_at };
  } catch (err) {
    logger.warn(TAG, 'Failed to read cached exchange rates', err);
    return null;
  }
};

const saveCachedRates = async (
  db: SQLiteDatabase,
  payload: ExchangeRates
): Promise<void> => {
  await db.runAsync(
    `INSERT INTO exchange_rates_cache (id, base_currency, rates_json, fetched_at)
     VALUES (1, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       base_currency = excluded.base_currency,
       rates_json = excluded.rates_json,
       fetched_at = excluded.fetched_at;`,
    [payload.base, JSON.stringify(payload.rates), payload.fetchedAt]
  );
};

const cacheAgeMs = (fetchedAt: string): number | null => {
  const ms = Date.parse(fetchedAt);
  return Number.isNaN(ms) ? null : Date.now() - ms;
};

/**
 * Returns fresh-enough rates: the cached copy when younger than
 * CACHE_TTL_MS, otherwise attempts a network refresh and persists it.
 * On network failure returns the stale cache (estimates degrade, never
 * disappear); returns null only when nothing has ever been fetched.
 */
export const ensureExchangeRates = async (
  db: SQLiteDatabase,
  fetchImpl?: FetchImpl
): Promise<ExchangeRates | null> => {
  const cached = await loadCachedRates(db);
  const age = cached ? cacheAgeMs(cached.fetchedAt) : null;
  if (cached && age !== null && age < CACHE_TTL_MS) {
    return cached;
  }
  try {
    const fresh = await fetchExchangeRates(fetchImpl);
    await saveCachedRates(db, fresh).catch((err) =>
      logger.warn(TAG, 'Failed to cache exchange rates', err)
    );
    return fresh;
  } catch (err) {
    logger.warn(TAG, 'Exchange rate refresh failed — using cache', err);
    return cached;
  }
};
