// Everything lives in this browser, in IndexedDB. The names start with
// "barabar" because all sites of one GitHub user share the same storage.

const channel = 'BroadcastChannel' in self ? new BroadcastChannel('barabar') : null;

const done = (request) =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

let opening;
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
  return done(run(db.transaction('groups').objectStore('groups')));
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
  return new Promise((resolve, reject) => {
    const tx = db.transaction('groups', 'readwrite', { durability: 'strict' });
    const store = tx.objectStore('groups');
    let saved;
    const request = store.get(id);
    request.onsuccess = () => {
      try {
        saved = change(request.result);
        if (saved) store.put(saved);
        else store.delete(id);
      } catch (error) {
        tx.abort();
        reject(error);
      }
    };
    tx.oncomplete = () => {
      if (!quiet) channel?.postMessage(id);
      resolve(saved);
    };
    tx.onabort = tx.onerror = () => reject(tx.error ?? new Error('Could not save'));
  });
}

export function onOtherTab(listener) {
  if (channel) channel.onmessage = listener;
}

/** Asks the browser not to clear the data when the phone runs low on space. */
export const keepData = () => navigator.storage?.persist?.().catch(() => false);

export const lastBackup = () => Number(localStorage.getItem('barabar.backup')) || 0;
export const noteBackup = () => localStorage.setItem('barabar.backup', String(Date.now()));
