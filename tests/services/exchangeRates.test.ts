import {
  ensureExchangeRates,
  fetchExchangeRates,
  kesRateFor,
  loadCachedRates,
  toKesMinorEstimate,
  type ExchangeRates,
} from '../../src/services/rates/exchangeRates';
import { runMigrations } from '../../src/database/migrationRunner';
import { migrations } from '../../src/database/migrations';
import { createRealSQLiteAdapter } from '../helpers/sqliteAdapter';
import type { SQLiteDatabase } from 'expo-sqlite';

const RATES: ExchangeRates = {
  base: 'USD',
  rates: { USD: 1, KES: 130, EUR: 0.92, JPY: 150 },
  fetchedAt: new Date().toISOString(),
};

describe('kesRateFor', () => {
  it('returns 1 for KES itself', () => {
    expect(kesRateFor('KES', RATES.rates)).toBe(1);
    expect(kesRateFor('kes', RATES.rates)).toBe(1);
  });

  it('derives KES-per-unit from the USD base', () => {
    // 1 USD = 130 KES; 1 EUR = 0.92 USD → 1 EUR ≈ 141.3 KES
    expect(kesRateFor('USD', RATES.rates)).toBeCloseTo(130);
    expect(kesRateFor('EUR', RATES.rates)).toBeCloseTo(130 / 0.92);
  });

  it('returns null for unknown, missing or null currencies', () => {
    expect(kesRateFor('XXX', RATES.rates)).toBeNull();
    expect(kesRateFor(null, RATES.rates)).toBeNull();
    expect(kesRateFor('', RATES.rates)).toBeNull();
  });
});

describe('toKesMinorEstimate', () => {
  it('converts minor units and rounds to the nearest unit', () => {
    // $100.00 × 130 = KES 13,000.00 → 1,300,000 minor units
    expect(toKesMinorEstimate(100_00, 130)).toBe(1_300_000);
    // 333 minor × (130/0.92) ≈ 47,054 minor
    expect(toKesMinorEstimate(333, 130 / 0.92)).toBe(47_054);
    expect(toKesMinorEstimate(-500, 130)).toBe(-65_000);
  });
});

describe('fetchExchangeRates', () => {
  const okFetch = () =>
    Promise.resolve({
      json: () =>
        Promise.resolve({
          result: 'success',
          rates: { USD: 1, KES: 130, EUR: 0.92 },
          time_last_update_utc: '2026-12-01 00:00:00 +0000',
        }),
    });

  it('parses a successful payload and uppercases codes', async () => {
    const rates = await fetchExchangeRates(okFetch as never);
    expect(rates.base).toBe('USD');
    expect(rates.rates['KES']).toBe(130);
    expect(rates.fetchedAt).toContain('2026-12-01');
  });

  it('rejects non-success or malformed payloads', async () => {
    const bad = () =>
      Promise.resolve({
        json: () => Promise.resolve({ result: 'error' }),
      });
    await expect(fetchExchangeRates(bad as never)).rejects.toThrow(
      'invalid payload'
    );

    const noKes = () =>
      Promise.resolve({
        json: () =>
          Promise.resolve({ result: 'success', rates: { USD: 1, EUR: 0.9 } }),
      });
    await expect(fetchExchangeRates(noKes as never)).rejects.toThrow('KES');
  });
});

describe('rate cache (real SQLite)', () => {
  let expoDb: SQLiteDatabase;
  let adapter: ReturnType<typeof createRealSQLiteAdapter>;

  beforeEach(async () => {
    adapter = createRealSQLiteAdapter(':memory:');
    expoDb = adapter.expoDb;
    await runMigrations(expoDb, migrations);
  });

  afterEach(() => {
    adapter.nativeDb.close();
  });

  it('returns null when nothing is cached', async () => {
    expect(await loadCachedRates(expoDb)).toBeNull();
  });

  it('round-trips rates through the cache table', async () => {
    const fresh = await fetchExchangeRates((async () => ({
      json: async () => ({
        result: 'success',
        rates: { USD: 1, KES: 131.5, EUR: 0.9 },
      }),
    })) as never);
    await ensureExchangeRates(expoDb, (async () => ({
      json: async () => ({
        result: 'success',
        rates: { USD: 1, KES: 131.5, EUR: 0.9 },
      }),
    })) as never);

    const cached = await loadCachedRates(expoDb);
    expect(cached?.rates['KES']).toBe(131.5);
    expect(kesRateFor('EUR', cached!.rates)).toBeCloseTo(131.5 / 0.9);
    void fresh;
  });

  it('serves fresh cache without hitting the network', async () => {
    let calls = 0;
    const countingFetch = (async () => {
      calls += 1;
      return {
        json: async () => ({
          result: 'success',
          rates: { USD: 1, KES: 130 },
        }),
      };
    }) as never;

    await ensureExchangeRates(expoDb, countingFetch);
    await ensureExchangeRates(expoDb, countingFetch);
    expect(calls).toBe(1); // second call used the fresh cache
  });

  it('falls back to a stale cache when the network fails', async () => {
    await ensureExchangeRates(expoDb, (async () => ({
      json: async () => ({
        result: 'success',
        rates: { USD: 1, KES: 129 },
        time_last_update_utc: '2020-01-01 00:00:00 +0000',
      }),
    })) as never);

    const stale = await ensureExchangeRates(expoDb, (async () => {
      throw new Error('offline');
    }) as never);
    expect(stale?.rates['KES']).toBe(129);
  });
});
