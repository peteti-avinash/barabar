// Everything lives in this browser, in IndexedDB. The names start with
// "barabar" because all sites of one GitHub user share the same storage.

const channel = 'BroadcastChannel' in self ? new BroadcastChannel('barabar') : null;

const PATIENCE = 8000;
let opening;
// Transactions that may be cancelled when the page goes away.
const loose = new Set();

/** Settles when the transaction ends, and gives up on one that never does. */
function finish(tx, result, canCancel) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error('The storage does not answer'));
      tx.abort();
    }, PATIENCE);
    const end = (settle) => () => {
      clearTimeout(timer);
      loose.delete(tx);
      settle();
    };
    if (canCancel) loose.add(tx);
    tx.oncomplete = end(() => resolve(result()));
    tx.onabort = end(() => reject(tx.error ?? new Error('Could not save')));
  });
}

// Safari keeps a page that was left frozen, with its unfinished transactions.
// Those would block every later save, so nothing may be left unfinished.
addEventListener('pagehide', () => {
  for (const tx of loose) tx.abort();
  opening?.then((db) => db.close(), () => {});
  opening = undefined;
});

function open() {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('barabar', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('groups', { keyPath: 'id' });
    request.onsuccess = () => {
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
    request.onerror = () => reject(request.error);
  });
  return opening;
}

async function read(run) {
  const db = await open();
  const tx = db.transaction('groups');
  const request = run(tx.objectStore('groups'));
  return finish(tx, () => request.result, true);
}

export const allGroups = () => read((s) => s.getAll());
export const getGroup = (id) => read((s) => s.get(id));

/**
 * Reads the group and saves what `change` makes of it, as one step, so that
 * two open tabs can't overwrite each other. Resolves once it is on disk.
 * `quiet` leaves other tabs alone, for things they don't show.
 */
export async function changeGroup(id, change, { quiet = false } = {}) {
  const db = await open();
  const tx = db.transaction('groups', 'readwrite', { durability: 'strict' });
  const store = tx.objectStore('groups');
  let saved;
  let problem;
  const request = store.get(id);
  request.onsuccess = () => {
    try {
      saved = change(request.result);
      if (saved) store.put(saved);
      else store.delete(id);
    } catch (error) {
      problem = error;
      tx.abort();
    }
  };
  try {
    await finish(tx, () => saved, quiet);
  } catch (error) {
    throw problem ?? error;
  }
  if (!quiet) channel?.postMessage(id);
  return saved;
}

export function onOtherTab(listener) {
  if (channel) channel.onmessage = listener;
}

/** Asks the browser not to clear the data when the phone runs low on space. */
export const keepData = () => navigator.storage?.persist?.().catch(() => false);

export const lastBackup = () => Number(localStorage.getItem('barabar.backup')) || 0;
export const noteBackup = () => localStorage.setItem('barabar.backup', String(Date.now()));
