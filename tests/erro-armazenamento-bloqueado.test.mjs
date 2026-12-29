// Navegador que bloqueia o armazenamento (até ler `localStorage` dá erro): o app precisa abrir.
import test from 'node:test';
import assert from 'node:assert/strict';

Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('Access is denied for this document.'); } });

test('com o armazenamento bloqueado nada quebra, e gravar avisa que não guardou', async () => {
  const guest = await import('../js/guest.js');
  const queue = await import('../js/sync-queue.js');
  const cycles = await import('../js/cycles.js');
  const { createPushNotices } = await import('../js/push.js');
  assert.equal(guest.isGuestModeActive(), false);
  assert.deepEqual(guest.loadGuestState().entries, []);
  assert.equal(guest.saveGuestState({ entries: [] }), false);
  assert.equal(queue.saveSyncQueue('u1', [{ kind: 'delete', id: 'x' }]), false);
  assert.equal(queue.countStoredPendingOps(), 0);
  assert.deepEqual(cycles.loadArchivedCycles('guest'), []);
  assert.doesNotThrow(() => createPushNotices({ rpc: async () => ({}), getUserId: () => 'u1', getDates: () => [] }));
});
