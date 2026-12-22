// Almacenamiento local en IndexedDB. Se usa desde la página y desde el service worker.
const DB_NOMBRE = 'finanzas';
const DB_VERSION = 1;
let _dbPromesa = null;

function abrirDB() {
  if (_dbPromesa) return _dbPromesa;
  _dbPromesa = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NOMBRE, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('movimientos')) {
        const s = db.createObjectStore('movimientos', { keyPath: 'id' });
        s.createIndex('fecha', 'fecha');
        s.createIndex('pendiente', 'pendiente'); // 1 = falta enviarlo al Sheet
      }
      if (!db.objectStoreNames.contains('config')) {
        db.createObjectStore('config', { keyPath: 'clave' });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => { db.close(); _dbPromesa = null; };
      resolve(db);
    };
    req.onerror = () => { _dbPromesa = null; reject(req.error); };
  });
  return _dbPromesa;
}

function _req(r) {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

async function _tx(store, modo, fn) {
  const db = await abrirDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, modo);
    let resultado;
    Promise.resolve(fn(tx.objectStore(store))).then((r) => { resultado = r; }, reject);
    tx.oncomplete = () => resolve(resultado);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

const DB = {
  todos: (store) => _tx(store, 'readonly', (s) => _req(s.getAll())),
  obtener: (store, clave) => _tx(store, 'readonly', (s) => _req(s.get(clave))),
  guardar: (store, obj) => _tx(store, 'readwrite', (s) => { s.put(obj); }),
  guardarVarios: (store, lista) => _tx(store, 'readwrite', (s) => { lista.forEach((o) => s.put(o)); }),
  borrar: (store, clave) => _tx(store, 'readwrite', (s) => { s.delete(clave); }),
  pendientes: () => _tx('movimientos', 'readonly', (s) => _req(s.index('pendiente').getAll(1))),
  contarPendientes: () => _tx('movimientos', 'readonly', (s) => _req(s.index('pendiente').count(1))),

  async config(clave, porDefecto) {
    const r = await DB.obtener('config', clave);
    return r ? r.valor : porDefecto;
  },
  ponerConfig: (clave, valor) => DB.guardar('config', { clave, valor }),

  // Marca como enviados solo los movimientos que no cambiaron mientras se enviaban.
  marcarEnviados: (enviados) => _tx('movimientos', 'readwrite', async (s) => {
    for (const m of enviados) {
      const actual = await _req(s.get(m.id));
      if (actual && actual.actualizado === m.actualizado && actual.pendiente === 1) {
        actual.pendiente = 0;
        s.put(actual);
      }
    }
  }),
};

function hoyISO(fecha = new Date()) {
  const y = fecha.getFullYear();
  const m = String(fecha.getMonth() + 1).padStart(2, '0');
  const d = String(fecha.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function nuevoId() {
  if (self.crypto && crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}
