// Sincronización con el Google Sheet (Apps Script publicado como app web).
// Lo usan la página y el service worker. Requiere db.js.

const LOTE = 200;

function _conBloqueo(fn) {
  const nav = self.navigator;
  if (nav && nav.locks && nav.locks.request) {
    return nav.locks.request('finanzas-sync', { ifAvailable: true }, (lock) => {
      if (!lock) return { ok: true, ocupado: true, enviados: 0 };
      return fn();
    });
  }
  return fn();
}

async function _post(url, cuerpo) {
  // text/plain evita la petición previa de CORS que Apps Script no responde.
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(cuerpo),
    redirect: 'follow',
  });
  const texto = await r.text();
  let datos;
  try { datos = JSON.parse(texto); } catch (e) {
    throw new Error('El Sheet no respondió JSON. Revisa la URL y que el acceso de la app web sea "Cualquier usuario".');
  }
  if (!datos.ok) throw new Error(datos.error || 'Error en el Sheet');
  return datos;
}

function _limpiar(m) {
  const { pendiente, ...resto } = m;
  return resto;
}

async function sincronizar({ motivo = 'manual', forzarConfig = false } = {}) {
  return _conBloqueo(async () => {
    const ajustes = await DB.config('sync', {});
    if (!ajustes.url || !ajustes.token) return { ok: false, error: 'Falta configurar la URL y el token del Sheet' };

    const pendientes = await DB.pendientes();
    const configPendiente = forzarConfig || (await DB.config('configPendiente', false));
    const cuentas = await DB.config('cuentas', []);
    const categorias = await DB.config('categorias', { gasto: [], ingreso: [] });

    let enviados = 0;
    const lotes = [];
    for (let i = 0; i < pendientes.length; i += LOTE) lotes.push(pendientes.slice(i, i + LOTE));
    if (!lotes.length && (configPendiente || motivo === 'cierre')) lotes.push([]);

    for (let i = 0; i < lotes.length; i++) {
      const lote = lotes[i];
      const cuerpo = { token: ajustes.token, accion: 'sync', motivo, movimientos: lote.map(_limpiar) };
      if (i === 0 && configPendiente) { cuerpo.cuentas = cuentas; cuerpo.categorias = categorias; }
      const resp = await _post(ajustes.url, cuerpo);
      const aceptados = new Set(resp.aceptados || []);
      await DB.marcarEnviados(lote.filter((m) => aceptados.has(m.id)));
      enviados += aceptados.size;
      if (i === 0 && configPendiente) await DB.ponerConfig('configPendiente', false);
    }

    const estado = await DB.config('estadoSync', {});
    estado.ultimo = new Date().toISOString();
    estado.ultimoMotivo = motivo;
    if (motivo === 'cierre' && (await DB.contarPendientes()) === 0) estado.ultimoDiaCerrado = hoyISO();
    estado.error = null;
    await DB.ponerConfig('estadoSync', estado);
    return { ok: true, enviados };
  }).catch(async (e) => {
    const estado = await DB.config('estadoSync', {});
    estado.error = String(e.message || e);
    estado.ultimoIntento = new Date().toISOString();
    await DB.ponerConfig('estadoSync', estado);
    throw e;
  });
}

async function probarConexion(url, token) {
  return _post(url, { token, accion: 'ping' });
}

// Trae todo lo que hay en el Sheet (para un celular nuevo o tras borrar datos).
async function descargarDelSheet() {
  const ajustes = await DB.config('sync', {});
  if (!ajustes.url || !ajustes.token) throw new Error('Falta configurar la URL y el token del Sheet');
  const datos = await _post(ajustes.url, { token: ajustes.token, accion: 'descargar' });
  const locales = new Map((await DB.todos('movimientos')).map((m) => [m.id, m]));
  const nuevos = [];
  for (const m of datos.movimientos || []) {
    const local = locales.get(m.id);
    if (!local || (local.pendiente !== 1 && (local.actualizado || '') < (m.actualizado || ''))) {
      nuevos.push({ ...m, pendiente: 0 });
    }
  }
  await DB.guardarVarios('movimientos', nuevos);
  if (datos.cuentas && datos.cuentas.length) await DB.ponerConfig('cuentas', datos.cuentas);
  if (datos.categorias && (datos.categorias.gasto || []).length) await DB.ponerConfig('categorias', datos.categorias);
  return { recibidos: nuevos.length };
}
