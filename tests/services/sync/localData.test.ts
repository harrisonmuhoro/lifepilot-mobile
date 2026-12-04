import { localDataLossWarning } from '../../../src/services/sync/localData';
import type { LocalDataSummary } from '../../../src/services/sync/localData';

const summary = (over: Partial<LocalDataSummary> = {}): LocalDataSummary => ({
  domainRows: 0,
  syncablePending: 0,
  deferredPending: 0,
  unsyncedTotal: 0,
  ...over,
});

describe('localDataLossWarning (D7)', () => {
  it('describes syncable pending ops as waiting to sync', () => {
    const text = localDataLossWarning(
      summary({ domainRows: 4, syncablePending: 2, unsyncedTotal: 2 })
    );
    expect(text).toContain('2 unsynced changes waiting to sync will be lost');
    expect(text).toContain('4 items');
    expect(text).toContain('cannot be undone');
  });

  it('describes deferred rows as local-only, never as waiting to sync', () => {
    const text = localDataLossWarning(
      summary({
        domainRows: 3,
        syncablePending: 0,
        deferredPending: 4,
        unsyncedTotal: 4,
      })
    );
    expect(text).toContain('4 local-only items');
    expect(text).toContain('not synced in this version');
    expect(text).not.toContain('waiting to sync');
  });

  it('distinguishes both kinds when present', () => {
    const text = localDataLossWarning(
      summary({
        domainRows: 9,
        syncablePending: 1,
        deferredPending: 2,
        unsyncedTotal: 3,
      })
    );
    expect(text).toContain('1 unsynced change waiting to sync');
    expect(text).toContain('2 local-only items');
  });

  it('still warns about domain rows when the outbox is empty', () => {
    const text = localDataLossWarning(summary({ domainRows: 7 }));
    expect(text).not.toContain('unsynced');
    expect(text).toContain('7 items');
  });

  it('uses singular wording for a single item', () => {
    const text = localDataLossWarning(
      summary({ domainRows: 1, syncablePending: 1, unsyncedTotal: 1 })
    );
    expect(text).toContain('1 unsynced change waiting to sync');
    expect(text).toContain('1 item');
  });
});
