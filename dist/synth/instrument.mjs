// One current backing track per studio. A reference is only published to
// localStorage after the Blob and its analysis have been committed together.
const database = 'vocaflow-studio';
let opening;
function open() {
  return (opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(database, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('backing');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      request.result.onversionchange = () => {
        request.result.close();
        opening = null;
      };
      resolve(request.result);
    };
  }).catch((e) => {
    opening = null;
    throw e;
  }));
}
async function record(mode, exec) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('backing', mode);
    const request = exec(tx.objectStore('backing'));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error || Error('Не удалось сохранить аудио'));
  });
}
export async function saveBacking(id, file, analysis) {
  return record('readwrite', (store) => store.put({ id, name: file.name, file, analysis }, 'current'));
}
export async function readBacking(id) {
  const data = await record('readonly', (store) => store.get('current'));
  if (!data || data.id !== id || !(data.file instanceof Blob)) return null;
  return { analysis: data.analysis, file: new File([data.file], data.name, { type: data.file.type }) };
}
export function clearBacking(id) {
  if (!id) return;
  return record('readwrite', (store) => {
    const request = store.get('current');
    request.onsuccess = () => {
      if (request.result?.id === id) store.delete('current');
    };
    return request;
  });
}
