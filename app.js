// Mis Finanzas: lógica de la interfaz.
'use strict';

const CUENTAS_INICIALES = [
  { nombre: 'Efectivo', tipo: 'efectivo', saldoInicial: 0 },
  { nombre: 'Bancolombia', tipo: 'banco', saldoInicial: 0 },
  { nombre: 'Nu', tipo: 'banco', saldoInicial: 0 },
  { nombre: 'Nequi', tipo: 'banco', saldoInicial: 0 },
];
const CATEGORIAS_INICIALES = {
  gasto: ['Comida', 'Mercado', 'Transporte', 'Vivienda', 'Servicios', 'Salud', 'Deporte', 'Educación',
    'Entretenimiento', 'Ropa', 'Suscripciones', 'Regalos', 'Otros gastos'],
  ingreso: ['Salario', 'Trabajos extra', 'YouTube', 'Intereses', 'Otros ingresos'],
};
const COLORES = ['#0f766e', '#d14343', '#3b6fd1', '#b7791f', '#7c3aed', '#db2777', '#059669', '#ea580c', '#4b5563', '#0891b2'];

const fmt = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 });
const fmtMes = new Intl.DateTimeFormat('es-CO', { month: 'long', year: 'numeric' });
const fmtMesCorto = new Intl.DateTimeFormat('es-CO', { month: 'short' });
const fmtDia = new Intl.DateTimeFormat('es-CO', { weekday: 'short', day: 'numeric', month: 'short' });

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];

const estado = {
  movimientos: [],
  cuentas: [],
  categorias: { gasto: [], ingreso: [] },
  mes: hoyISO().slice(0, 7), // 'YYYY-MM'
  vista: 'movimientos',
  tipoResumen: 'gasto',
  tipoCategorias: 'gasto',
  editando: null,
  tipoForm: 'gasto',
  cuentaEditando: null,
  cuentaVista: null, // null = todas (saldo general)
  ocultarSaldo: false,
  sincronizando: false,
};

// ---------- utilidades ----------
function esc(t) {
  return String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function dinero(n) { return fmt.format(n || 0); }
function leerMonto(texto) {
  const negativo = /^\s*-/.test(texto);
  const n = parseInt(String(texto).replace(/[^\d]/g, ''), 10) || 0;
  return negativo ? -n : n;
}
function formatearCampoMonto(input, permitirNegativo = false) {
  input.addEventListener('input', () => {
    const neg = permitirNegativo && /^\s*-/.test(input.value);
    const n = parseInt(input.value.replace(/[^\d]/g, ''), 10);
    input.value = isNaN(n) ? (neg ? '-' : '') : (neg ? '-' : '') + '$' + n.toLocaleString('es-CO');
  });
}
function fechaLocal(iso) { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); }
function sumarMes(mes, delta) {
  const [y, m] = mes.split('-').map(Number);
  const f = new Date(y, m - 1 + delta, 1);
  return `${f.getFullYear()}-${String(f.getMonth() + 1).padStart(2, '0')}`;
}
function aviso(texto, ms = 2500) {
  const a = $('#aviso');
  a.textContent = texto;
  a.classList.add('visible');
  clearTimeout(aviso._t);
  aviso._t = setTimeout(() => a.classList.remove('visible'), ms);
}
function colorDe(texto) {
  let h = 0;
  for (const c of texto || '') h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return COLORES[h % COLORES.length];
}
function activos() { return estado.movimientos.filter((m) => !m.eliminado); }
function delMes(mes) { return activos().filter((m) => m.fecha.startsWith(mes)); }
function totales(lista) {
  let ingresos = 0, gastos = 0;
  for (const m of lista) {
    if (m.tipo === 'ingreso') ingresos += m.monto;
    else if (m.tipo === 'gasto') gastos += m.monto;
  }
  return { ingresos, gastos, balance: ingresos - gastos };
}
function enTotal(c) { return c.enTotal !== false; }
function saldoGeneral() {
  return estado.cuentas.filter(enTotal).reduce((s, c) => s + saldoCuenta(c.nombre), 0);
}
function saldoTodas() {
  return estado.cuentas.reduce((s, c) => s + saldoCuenta(c.nombre), 0);
}
function saldoCuenta(nombre) {
  const c = estado.cuentas.find((x) => x.nombre === nombre);
  let s = c ? Number(c.saldoInicial) || 0 : 0;
  for (const m of activos()) {
    if (m.tipo === 'ingreso' && m.cuenta === nombre) s += m.monto;
    if (m.tipo === 'gasto' && m.cuenta === nombre) s -= m.monto;
    if (m.tipo === 'transferencia') {
      if (m.cuenta === nombre) s -= m.monto;
      if (m.cuentaDestino === nombre) s += m.monto;
    }
  }
  return s;
}

// ---------- carga y guardado ----------
async function cargar() {
  estado.cuentas = await DB.config('cuentas', null);
  if (!estado.cuentas) {
    estado.cuentas = CUENTAS_INICIALES;
    await DB.ponerConfig('cuentas', estado.cuentas);
    await DB.ponerConfig('configPendiente', true);
  }
  estado.categorias = await DB.config('categorias', null);
  if (!estado.categorias) {
    estado.categorias = CATEGORIAS_INICIALES;
    await DB.ponerConfig('categorias', estado.categorias);
    await DB.ponerConfig('configPendiente', true);
  }
  estado.movimientos = await DB.todos('movimientos');
  estado.cuentaVista = await DB.config('cuentaVista', null);
  estado.ocultarSaldo = await DB.config('ocultarSaldo', false);
}

async function guardarConfig() {
  await DB.ponerConfig('cuentas', estado.cuentas);
  await DB.ponerConfig('categorias', estado.categorias);
  await DB.ponerConfig('configPendiente', true);
  programarSync('config');
}

async function guardarMovimiento(m) {
  m.actualizado = new Date().toISOString();
  m.pendiente = 1;
  await DB.guardar('movimientos', m);
  const i = estado.movimientos.findIndex((x) => x.id === m.id);
  if (i >= 0) estado.movimientos[i] = m; else estado.movimientos.push(m);
  pedirAlmacenPersistente();
  programarSync('guardado');
}

// ---------- render ----------
function render() {
  $('#tituloMes').textContent = fmtMes.format(fechaLocal(estado.mes + '-01'));
  if (estado.vista === 'movimientos') renderMovimientos();
  if (estado.vista === 'resumen') renderResumen();
  if (estado.vista === 'cuentas') renderCuentas();
  if (estado.vista === 'ajustes') renderAjustes();
  $('#botonNuevo').hidden = estado.vista === 'ajustes';
  renderChipSync();
}

function itemHTML(m) {
  let titulo, detalle, color, signo, clase;
  if (m.tipo === 'transferencia') {
    titulo = 'Transferencia';
    detalle = `${m.cuenta} → ${m.cuentaDestino}`;
    color = 'var(--transfer)'; signo = ''; clase = 'transferencia';
  } else {
    titulo = m.categoria;
    detalle = m.cuenta;
    color = colorDe(m.categoria);
    signo = m.tipo === 'gasto' ? '−' : '+';
    clase = m.tipo;
  }
  if (m.nota) detalle += ' · ' + m.nota;
  return `<button class="item" data-id="${esc(m.id)}">
    <span class="punto" style="background:${color}">${esc((titulo || '?').charAt(0).toUpperCase())}</span>
    <span class="info"><b>${esc(titulo)}</b><span>${esc(detalle)}</span></span>
    <span><span class="valor ${clase}">${signo}${esc(dinero(m.monto))}</span>${m.pendiente ? '<span class="marca-pend">sin enviar</span>' : ''}</span>
  </button>`;
}

function renderSaldoInicio() {
  const cv = estado.cuentaVista;
  if (cv && !estado.cuentas.some((c) => c.nombre === cv)) estado.cuentaVista = null;
  const valor = estado.cuentaVista ? saldoCuenta(estado.cuentaVista) : saldoGeneral();
  $('#saldoEtiqueta').textContent = estado.cuentaVista || 'Saldo general';
  $('#saldoValor').textContent = estado.ocultarSaldo ? '$ ••••••' : dinero(valor);
  $('#saldoValor').className = !estado.ocultarSaldo && valor < 0 ? 'gasto' : '';
}

function deLaVista(lista) {
  const cv = estado.cuentaVista;
  return cv ? lista.filter((m) => m.cuenta === cv || m.cuentaDestino === cv) : lista;
}

function renderMovimientos() {
  renderSaldoInicio();
  const lista = deLaVista(delMes(estado.mes));
  const t = totales(lista);
  $('#totIngresos').textContent = dinero(t.ingresos);
  $('#totGastos').textContent = dinero(t.gastos);
  $('#totBalance').textContent = dinero(t.balance);
  $('#totBalance').className = t.balance < 0 ? 'gasto' : '';

  const q = $('#buscar').value.trim().toLowerCase();
  const filtrada = q
    ? lista.filter((m) => [m.nota, m.categoria, m.cuenta, m.cuentaDestino].some((v) => (v || '').toLowerCase().includes(q)))
    : lista;
  filtrada.sort((a, b) => (b.fecha + b.creado).localeCompare(a.fecha + a.creado));

  const dias = new Map();
  for (const m of filtrada) {
    if (!dias.has(m.fecha)) dias.set(m.fecha, []);
    dias.get(m.fecha).push(m);
  }
  if (!dias.size) {
    $('#listaMovimientos').innerHTML = `<p class="vacio">${q ? 'Nada coincide con la búsqueda.' : 'Sin movimientos este mes.<br>Toca + para registrar uno.'}</p>`;
    return;
  }
  let html = '';
  for (const [fecha, items] of dias) {
    const td = totales(items);
    html += `<div class="dia"><div class="dia-cabecera"><span>${esc(fmtDia.format(fechaLocal(fecha)))}</span>
      <span>${td.ingresos ? '<span class="ingreso">+' + esc(dinero(td.ingresos)) + '</span> ' : ''}${td.gastos ? '<span class="gasto">−' + esc(dinero(td.gastos)) + '</span>' : ''}</span></div>
      <div class="lista">${items.map(itemHTML).join('')}</div></div>`;
  }
  $('#listaMovimientos').innerHTML = html;
}

function renderResumen() {
  const tipo = estado.tipoResumen;
  const lista = delMes(estado.mes).filter((m) => m.tipo === tipo);
  const total = lista.reduce((s, m) => s + m.monto, 0);
  const anterior = delMes(sumarMes(estado.mes, -1)).filter((m) => m.tipo === tipo).reduce((s, m) => s + m.monto, 0);
  $('#resTotal').textContent = dinero(total);
  $('#resTotal').className = tipo;
  $('#resAnterior').textContent = dinero(anterior);

  const porCat = new Map();
  for (const m of lista) porCat.set(m.categoria, (porCat.get(m.categoria) || 0) + m.monto);
  const filas = [...porCat].sort((a, b) => b[1] - a[1]);
  $('#listaCategorias').innerHTML = filas.length
    ? `<div class="lista">${filas.map(([cat, v]) => {
      const pct = total ? Math.round((v / total) * 100) : 0;
      return `<div class="cat"><div class="fila-entre"><span>${esc(cat)}</span><span><b>${esc(dinero(v))}</b> <span class="tenue">${pct}%</span></span></div>
        <div class="barra-pct"><div style="width:${pct}%;background:${colorDe(cat)}"></div></div></div>`;
    }).join('')}</div>`
    : `<p class="vacio">Sin ${tipo === 'gasto' ? 'gastos' : 'ingresos'} este mes.</p>`;

  const meses = [];
  for (let i = 5; i >= 0; i--) {
    const mes = sumarMes(estado.mes, -i);
    meses.push([mes, delMes(mes).filter((m) => m.tipo === tipo).reduce((s, m) => s + m.monto, 0)]);
  }
  const max = Math.max(1, ...meses.map((x) => x[1]));
  $('#graficoMeses').innerHTML = meses.map(([mes, v]) =>
    `<div class="col" title="${esc(dinero(v))}"><div style="height:${Math.round((v / max) * 100)}%;background:var(--${tipo})"></div>
      <small>${esc(fmtMesCorto.format(fechaLocal(mes + '-01')).replace('.', ''))}</small></div>`).join('');
}

function renderCuentas() {
  const html = estado.cuentas.map((c, i) => {
    const s = saldoCuenta(c.nombre);
    return `<button class="item" data-cuenta="${i}">
      <span class="punto" style="background:${colorDe(c.nombre)}">${esc(c.nombre.charAt(0).toUpperCase())}</span>
      <span class="info"><b>${esc(c.nombre)}</b><span>${esc(c.tipo)}${enTotal(c) ? '' : ' · ⊘ fuera del saldo general'}</span></span>
      <span class="valor ${s < 0 ? 'gasto' : ''}">${esc(dinero(s))}</span></button>`;
  }).join('');
  $('#listaCuentas').innerHTML = `<div class="lista">${html || '<p class="vacio">Sin cuentas.</p>'}</div>`;
  $('#patrimonio').textContent = dinero(saldoGeneral());
  const hayFuera = estado.cuentas.some((c) => !enTotal(c));
  $('#filaTodas').hidden = !hayFuera;
  $('#patrimonioTodas').textContent = dinero(saldoTodas());
}

// ---------- selector de cuenta del inicio ----------
function abrirSelectorCuenta() {
  const opciones = [{ nombre: null, titulo: 'Total', valor: saldoGeneral(), nota: '' }]
    .concat(estado.cuentas.map((c) => ({
      nombre: c.nombre, titulo: c.nombre, valor: saldoCuenta(c.nombre), nota: enTotal(c) ? '' : ' · fuera del total',
    })));
  $('#listaSelCuenta').innerHTML = opciones.map((o, i) => `<button type="button" class="opcion-cuenta ${o.nombre === estado.cuentaVista ? 'activa' : ''}" data-opcion="${i}">
      <span class="radio"></span>
      <span class="info"><b>${esc(o.titulo)}</b><span>${esc(dinero(o.valor))}${esc(o.nota)}</span></span></button>`).join('');
  $('#listaSelCuenta').onclick = async (e) => {
    const b = e.target.closest('[data-opcion]');
    if (!b) return;
    estado.cuentaVista = opciones[Number(b.dataset.opcion)].nombre;
    await DB.ponerConfig('cuentaVista', estado.cuentaVista);
    $('#dlgSelCuenta').close();
    render();
  };
  $('#selOcultar').checked = estado.ocultarSaldo;
  $('#dlgSelCuenta').showModal();
}

async function renderAjustes() {
  const sync = await DB.config('sync', {});
  $('#cfgUrl').value = sync.url || '';
  $('#cfgToken').value = sync.token || '';
  const sel = $('#cfgHoraCierre');
  if (!sel.options.length) {
    for (let h = 17; h <= 23; h++) sel.add(new Option(`${h}:00`, String(h)));
  }
  sel.value = String(await DB.config('horaCierre', 21));
  await renderEstadoSync();
  const cats = estado.categorias[estado.tipoCategorias];
  $('#listaEditCategorias').innerHTML = cats.map((c, i) => `<div class="edit-cat"><span>${esc(c)}</span>
    <button data-renombrar="${i}" aria-label="Renombrar">✎</button><button data-borrar="${i}" aria-label="Borrar">✕</button></div>`).join('');
  const persistente = navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : false;
  $('#estadoAlmacen').textContent = persistente
    ? 'El navegador marcó tus datos como persistentes: no los borra por falta de espacio.'
    : 'Tus datos aún no están marcados como persistentes. Instala la app en la pantalla de inicio para protegerlos.';
}

async function renderEstadoSync() {
  const e = await DB.config('estadoSync', {});
  const n = await DB.contarPendientes();
  const partes = [];
  partes.push(n ? `${n} movimiento${n === 1 ? '' : 's'} sin enviar.` : 'Todo enviado.');
  if (e.ultimo) partes.push('Último envío: ' + new Date(e.ultimo).toLocaleString('es-CO', { dateStyle: 'short', timeStyle: 'short' }) + '.');
  if (e.error) partes.push('Último error: ' + e.error);
  const el = $('#estadoSync');
  if (el) el.textContent = partes.join(' ');
}

async function renderChipSync() {
  const chip = $('#chipSync');
  const n = await DB.contarPendientes();
  const e = await DB.config('estadoSync', {});
  const sync = await DB.config('sync', {});
  chip.classList.remove('pendiente', 'error');
  if (estado.sincronizando) chip.textContent = '↻ enviando';
  else if (!sync.url) { chip.textContent = 'Sin Sheet'; if (n) chip.classList.add('pendiente'); }
  else if (n) { chip.textContent = `${n} sin enviar`; chip.classList.add(e.error && navigator.onLine ? 'error' : 'pendiente'); }
  else chip.textContent = '✓ al día';
}

// ---------- formulario de movimiento ----------
function llenarSelect(sel, opciones, valor) {
  sel.innerHTML = opciones.map((o) => `<option value="${esc(o)}">${esc(o)}</option>`).join('');
  if (valor != null && opciones.includes(valor)) sel.value = valor;
}

function ponerTipoForm(tipo) {
  estado.tipoForm = tipo;
  $$('#segTipo button').forEach((b) => b.classList.toggle('activo', b.dataset.tipo === tipo));
  const esTransfer = tipo === 'transferencia';
  $('#grpDestino').hidden = !esTransfer;
  $('#grpCategoria').hidden = esTransfer;
  $('#lblCuenta').textContent = esTransfer ? 'Desde' : 'Cuenta';
  if (!esTransfer) {
    const actual = $('#fCategoria').value;
    llenarSelect($('#fCategoria'), estado.categorias[tipo], actual);
  }
}

async function abrirFormulario(m) {
  estado.editando = m || null;
  const nombres = estado.cuentas.map((c) => c.nombre);
  const ultimaCuenta = await DB.config('ultimaCuenta', nombres[0]);
  llenarSelect($('#fCuenta'), nombres, m ? m.cuenta : ultimaCuenta);
  llenarSelect($('#fDestino'), nombres, m ? m.cuentaDestino : nombres.find((n) => n !== ultimaCuenta));
  const tipo = m ? m.tipo : 'gasto';
  llenarSelect($('#fCategoria'), estado.categorias[tipo === 'transferencia' ? 'gasto' : tipo], m ? m.categoria : null);
  ponerTipoForm(tipo);
  if (m && m.tipo !== 'transferencia') $('#fCategoria').value = m.categoria;
  $('#fMonto').value = m ? '$' + m.monto.toLocaleString('es-CO') : '';
  const hoy = hoyISO();
  $('#fFecha').value = m ? m.fecha : (hoy.startsWith(estado.mes) ? hoy : estado.mes + '-01');
  $('#fNota').value = m ? m.nota || '' : '';
  $('#fEliminar').hidden = !m;
  $('#fError').textContent = '';
  $('#dlgMovimiento').showModal();
  if (!m) setTimeout(() => $('#fMonto').focus(), 50);
}

async function enviarFormulario(ev) {
  ev.preventDefault();
  const monto = leerMonto($('#fMonto').value);
  const tipo = estado.tipoForm;
  const cuenta = $('#fCuenta').value;
  const destino = $('#fDestino').value;
  if (monto <= 0) { $('#fError').textContent = 'Escribe un monto mayor que cero.'; return; }
  if (!$('#fFecha').value) { $('#fError').textContent = 'Elige la fecha.'; return; }
  if (!cuenta) { $('#fError').textContent = 'Crea una cuenta primero.'; return; }
  if (tipo === 'transferencia' && destino === cuenta) { $('#fError').textContent = 'La cuenta de destino debe ser otra.'; return; }
  const base = estado.editando ? { ...estado.editando } : { id: nuevoId(), creado: new Date().toISOString(), eliminado: false };
  Object.assign(base, {
    fecha: $('#fFecha').value,
    tipo,
    monto,
    cuenta,
    cuentaDestino: tipo === 'transferencia' ? destino : '',
    categoria: tipo === 'transferencia' ? 'Transferencia' : $('#fCategoria').value,
    nota: $('#fNota').value.trim(),
  });
  await guardarMovimiento(base);
  await DB.ponerConfig('ultimaCuenta', cuenta);
  $('#dlgMovimiento').close();
  estado.mes = base.fecha.slice(0, 7);
  render();
  aviso(estado.editando ? 'Movimiento actualizado' : 'Movimiento guardado');
}

async function eliminarMovimiento() {
  if (!estado.editando || !confirm('¿Eliminar este movimiento?')) return;
  await guardarMovimiento({ ...estado.editando, eliminado: true });
  $('#dlgMovimiento').close();
  render();
  aviso('Movimiento eliminado');
}

// ---------- cuentas ----------
function abrirCuenta(i) {
  estado.cuentaEditando = i;
  const c = i == null ? null : estado.cuentas[i];
  $('#tituloCuenta').textContent = c ? 'Editar cuenta' : 'Nueva cuenta';
  $('#cNombre').value = c ? c.nombre : '';
  $('#cTipo').value = c ? c.tipo : 'banco';
  $('#cEnTotal').checked = c ? enTotal(c) : true;
  $('#cSaldo').value = c && c.saldoInicial ? (c.saldoInicial < 0 ? '-' : '') + '$' + Math.abs(c.saldoInicial).toLocaleString('es-CO') : '';
  $('#cEliminar').hidden = !c;
  $('#cError').textContent = '';
  $('#dlgCuenta').showModal();
}

async function renombrarEnMovimientos(campoFiltro, viejo, nuevo, tipo) {
  const cambiados = [];
  for (const m of estado.movimientos) {
    let cambio = false;
    if (campoFiltro === 'cuenta') {
      if (m.cuenta === viejo) { m.cuenta = nuevo; cambio = true; }
      if (m.cuentaDestino === viejo) { m.cuentaDestino = nuevo; cambio = true; }
    } else if (m.categoria === viejo && m.tipo === tipo) { m.categoria = nuevo; cambio = true; }
    if (cambio) { m.actualizado = new Date().toISOString(); m.pendiente = 1; cambiados.push(m); }
  }
  if (cambiados.length) await DB.guardarVarios('movimientos', cambiados);
  return cambiados.length;
}

async function enviarCuenta(ev) {
  ev.preventDefault();
  const nombre = $('#cNombre').value.trim();
  const i = estado.cuentaEditando;
  if (!nombre) { $('#cError').textContent = 'Escribe un nombre.'; return; }
  if (estado.cuentas.some((c, j) => j !== i && c.nombre.toLowerCase() === nombre.toLowerCase())) {
    $('#cError').textContent = 'Ya existe una cuenta con ese nombre.'; return;
  }
  const datos = { nombre, tipo: $('#cTipo').value, saldoInicial: leerMonto($('#cSaldo').value), enTotal: $('#cEnTotal').checked };
  if (i == null) estado.cuentas.push(datos);
  else {
    const viejo = estado.cuentas[i].nombre;
    if (viejo !== nombre) {
      await renombrarEnMovimientos('cuenta', viejo, nombre);
      if (estado.cuentaVista === viejo) { estado.cuentaVista = nombre; await DB.ponerConfig('cuentaVista', nombre); }
    }
    estado.cuentas[i] = datos;
  }
  await guardarConfig();
  $('#dlgCuenta').close();
  render();
}

async function eliminarCuenta() {
  const c = estado.cuentas[estado.cuentaEditando];
  if (activos().some((m) => m.cuenta === c.nombre || m.cuentaDestino === c.nombre)) {
    $('#cError').textContent = 'Esta cuenta tiene movimientos. Pásalos a otra cuenta antes de eliminarla.';
    return;
  }
  if (!confirm(`¿Eliminar la cuenta ${c.nombre}?`)) return;
  estado.cuentas.splice(estado.cuentaEditando, 1);
  await guardarConfig();
  $('#dlgCuenta').close();
  render();
}

// ---------- categorías ----------
async function nuevaCategoria() {
  const tipo = estado.tipoCategorias;
  const nombre = (prompt(`Nueva categoría de ${tipo === 'gasto' ? 'gastos' : 'ingresos'}:`) || '').trim();
  if (!nombre) return;
  if (estado.categorias[tipo].some((c) => c.toLowerCase() === nombre.toLowerCase())) return aviso('Esa categoría ya existe');
  estado.categorias[tipo].push(nombre);
  await guardarConfig();
  renderAjustes();
}

async function accionCategoria(ev) {
  const b = ev.target.closest('button');
  if (!b) return;
  const tipo = estado.tipoCategorias;
  const lista = estado.categorias[tipo];
  if (b.dataset.renombrar != null) {
    const i = Number(b.dataset.renombrar);
    const nuevo = (prompt('Nuevo nombre:', lista[i]) || '').trim();
    if (!nuevo || nuevo === lista[i]) return;
    if (lista.some((c, j) => j !== i && c.toLowerCase() === nuevo.toLowerCase())) return aviso('Esa categoría ya existe');
    const n = await renombrarEnMovimientos('categoria', lista[i], nuevo, tipo);
    lista[i] = nuevo;
    await guardarConfig();
    aviso(n ? `Renombrada en ${n} movimientos` : 'Categoría renombrada');
  } else if (b.dataset.borrar != null) {
    const i = Number(b.dataset.borrar);
    if (activos().some((m) => m.tipo === tipo && m.categoria === lista[i])) {
      return aviso('Tiene movimientos: renómbrala o cámbialos de categoría primero', 3500);
    }
    if (!confirm(`¿Borrar la categoría ${lista[i]}?`)) return;
    lista.splice(i, 1);
    await guardarConfig();
  }
  renderAjustes();
}

// ---------- sincronización ----------
let _syncTimer = null;
function programarSync(motivo) {
  renderChipSync();
  clearTimeout(_syncTimer);
  _syncTimer = setTimeout(() => ejecutarSync(motivo, true), 1500);
  // Si no hay red, Chrome envía cuando vuelva aunque la app esté cerrada.
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.ready.then((reg) => reg.sync && reg.sync.register('sync-movimientos')).catch(() => {});
  }
}

async function ejecutarSync(motivo, silencioso = false) {
  const sync = await DB.config('sync', {});
  if (!sync.url || !sync.token) {
    if (!silencioso) aviso('Configura el Google Sheet en Ajustes');
    return;
  }
  if (!navigator.onLine) {
    if (!silencioso) aviso('Sin conexión: se enviará cuando vuelva');
    return;
  }
  if (estado.sincronizando) return;
  estado.sincronizando = true;
  renderChipSync();
  try {
    const r = await sincronizar({ motivo });
    estado.movimientos = await DB.todos('movimientos');
    if (!silencioso) aviso(r.enviados ? `Enviados ${r.enviados} movimientos` : 'Todo al día');
  } catch (e) {
    if (!silencioso) aviso('No se pudo sincronizar: ' + e.message, 4000);
  } finally {
    estado.sincronizando = false;
    render();
  }
}

async function revisarCierreDelDia() {
  const e = await DB.config('estadoSync', {});
  const hoy = hoyISO();
  const hora = Number(await DB.config('horaCierre', 21));
  const pendientes = await DB.contarPendientes();
  // Desde la hora de cierre: cierra el día una vez y envía cualquier cosa que se registre después.
  // Antes de esa hora: si quedó algo pendiente de días anteriores, lo envía.
  const tarde = new Date().getHours() >= hora;
  if ((tarde && (e.ultimoDiaCerrado !== hoy || pendientes)) ||
      (pendientes && (e.ultimoDiaCerrado || '') < hoy)) {
    ejecutarSync('cierre', true);
  }
}

async function registrarSyncPeriodico() {
  try {
    const reg = await navigator.serviceWorker.ready;
    if (!reg.periodicSync) return;
    const permiso = await navigator.permissions.query({ name: 'periodic-background-sync' });
    if (permiso.state === 'granted') await reg.periodicSync.register('sync-diario', { minInterval: 12 * 60 * 60 * 1000 });
  } catch (e) { /* no soportado */ }
}

async function guardarAjustesSync(probar) {
  const url = $('#cfgUrl').value.trim();
  const token = $('#cfgToken').value.trim();
  if (!/^https:\/\/script\.google(usercontent)?\.com\//.test(url)) return aviso('La URL debe empezar por https://script.google.com/', 3500);
  if (!token) return aviso('Pega el token');
  if (probar) {
    try { await probarConexion(url, token); aviso('Conexión correcta con el Sheet'); }
    catch (e) { aviso('Falló: ' + e.message, 4500); }
    return;
  }
  await DB.ponerConfig('sync', { url, token });
  await DB.ponerConfig('horaCierre', Number($('#cfgHoraCierre').value));
  await DB.ponerConfig('configPendiente', true);
  aviso('Guardado');
  ejecutarSync('config');
}

let _pidioPersistencia = false;
async function pedirAlmacenPersistente() {
  if (_pidioPersistencia || !navigator.storage || !navigator.storage.persist) return;
  _pidioPersistencia = true;
  try { await navigator.storage.persist(); } catch (e) { /* nada */ }
}

// ---------- CSV ----------
const COLUMNAS_CSV = ['id', 'fecha', 'tipo', 'monto', 'cuenta', 'cuenta_destino', 'categoria', 'nota', 'creado', 'actualizado', 'eliminado'];

function csvCelda(v) {
  const s = String(v ?? '');
  return /[",\n\r;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function exportarCsv() {
  const filas = [COLUMNAS_CSV.join(',')];
  const lista = [...estado.movimientos].sort((a, b) => a.fecha.localeCompare(b.fecha));
  for (const m of lista) {
    filas.push([m.id, m.fecha, m.tipo, m.monto, m.cuenta, m.cuentaDestino, m.categoria, m.nota, m.creado, m.actualizado, m.eliminado ? 'TRUE' : 'FALSE']
      .map(csvCelda).join(','));
  }
  const blob = new Blob(['\ufeff' + filas.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `finanzas-${hoyISO()}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

async function importarCsv(archivo) {
  const texto = (await archivo.text()).replace(/^\ufeff/, '');
  const { movimientos, nuevasCuentas, nuevasCategorias, omitidas } = ImportadorCSV.convertir(texto, new Map(estado.movimientos.map((m) => [m.id, m])));
  if (!movimientos.length) return aviso(`No encontré movimientos para importar${omitidas ? ` (${omitidas} filas omitidas)` : ''}`, 4000);
  if (!confirm(`Importar ${movimientos.length} movimientos${omitidas ? ` (se omiten ${omitidas} filas)` : ''}?`)) return;
  const ahora = new Date().toISOString();
  for (const m of movimientos) { m.pendiente = 1; m.actualizado = m.actualizado || ahora; }
  await DB.guardarVarios('movimientos', movimientos);
  for (const c of nuevasCuentas) if (!estado.cuentas.some((x) => x.nombre === c)) estado.cuentas.push({ nombre: c, tipo: 'otro', saldoInicial: 0, enTotal: true });
  for (const tipo of ['gasto', 'ingreso']) {
    for (const c of nuevasCategorias[tipo]) if (!estado.categorias[tipo].includes(c)) estado.categorias[tipo].push(c);
  }
  await guardarConfig();
  estado.movimientos = await DB.todos('movimientos');
  render();
  aviso(`Importados ${movimientos.length} movimientos`);
}

// ---------- eventos ----------
function cambiarVista(v) {
  estado.vista = v;
  $$('.vista').forEach((s) => s.classList.toggle('activa', s.id === 'vista-' + v));
  $$('.tabs button').forEach((b) => b.classList.toggle('activo', b.dataset.vista === v));
  window.scrollTo(0, 0);
  render();
}

function conectarEventos() {
  $$('.tabs button').forEach((b) => b.addEventListener('click', () => cambiarVista(b.dataset.vista)));
  $('#mesAnterior').addEventListener('click', () => { estado.mes = sumarMes(estado.mes, -1); render(); });
  $('#mesSiguiente').addEventListener('click', () => { estado.mes = sumarMes(estado.mes, 1); render(); });
  $('#chipSync').addEventListener('click', () => ejecutarSync('manual'));
  $('#botonSaldo').addEventListener('click', abrirSelectorCuenta);
  $('#selCancelar').addEventListener('click', () => $('#dlgSelCuenta').close());
  $('#selOcultar').addEventListener('change', async (e) => {
    estado.ocultarSaldo = e.target.checked;
    await DB.ponerConfig('ocultarSaldo', estado.ocultarSaldo);
    renderSaldoInicio();
  });
  $('#buscar').addEventListener('input', renderMovimientos);
  $('#botonNuevo').addEventListener('click', () => (estado.vista === 'cuentas' ? abrirCuenta(null) : abrirFormulario(null)));
  $('#listaMovimientos').addEventListener('click', (e) => {
    const b = e.target.closest('[data-id]');
    if (b) abrirFormulario(estado.movimientos.find((m) => m.id === b.dataset.id));
  });

  $$('#segTipo button').forEach((b) => b.addEventListener('click', () => ponerTipoForm(b.dataset.tipo)));
  $('#formMovimiento').addEventListener('submit', enviarFormulario);
  $('#fCancelar').addEventListener('click', () => $('#dlgMovimiento').close());
  $('#fEliminar').addEventListener('click', eliminarMovimiento);
  formatearCampoMonto($('#fMonto'));

  $('#nuevaCuenta').addEventListener('click', () => abrirCuenta(null));
  $('#listaCuentas').addEventListener('click', (e) => {
    const b = e.target.closest('[data-cuenta]');
    if (b) abrirCuenta(Number(b.dataset.cuenta));
  });
  $('#formCuenta').addEventListener('submit', enviarCuenta);
  $('#cCancelar').addEventListener('click', () => $('#dlgCuenta').close());
  $('#cEliminar').addEventListener('click', eliminarCuenta);
  formatearCampoMonto($('#cSaldo'), true);

  $$('#segResumen button').forEach((b) => b.addEventListener('click', () => {
    estado.tipoResumen = b.dataset.tipo;
    $$('#segResumen button').forEach((x) => x.classList.toggle('activo', x === b));
    renderResumen();
  }));
  $$('#segCategorias button').forEach((b) => b.addEventListener('click', () => {
    estado.tipoCategorias = b.dataset.tipo;
    $$('#segCategorias button').forEach((x) => x.classList.toggle('activo', x === b));
    renderAjustes();
  }));
  $('#nuevaCategoria').addEventListener('click', nuevaCategoria);
  $('#listaEditCategorias').addEventListener('click', accionCategoria);

  $('#guardarSync').addEventListener('click', () => guardarAjustesSync(false));
  $('#probarSync').addEventListener('click', () => guardarAjustesSync(true));
  $('#sincronizarAhora').addEventListener('click', () => ejecutarSync('manual'));
  $('#traerSheet').addEventListener('click', async () => {
    if (!confirm('Traer los movimientos del Sheet a este celular? Los que ya tienes no se duplican.')) return;
    try {
      const r = await descargarDelSheet();
      await cargar();
      render();
      aviso(`Recibidos ${r.recibidos} movimientos`);
    } catch (e) { aviso('No se pudo: ' + e.message, 4000); }
  });
  $('#exportarCsv').addEventListener('click', exportarCsv);
  $('#importarCsv').addEventListener('click', () => $('#archivoCsv').click());
  $('#archivoCsv').addEventListener('change', (e) => {
    const f = e.target.files[0];
    if (f) importarCsv(f).catch((err) => aviso('Error al importar: ' + err.message, 4000));
    e.target.value = '';
  });

  window.addEventListener('online', () => ejecutarSync('conexion', true));
  window.addEventListener('offline', renderChipSync);
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible') return;
    estado.movimientos = await DB.todos('movimientos');
    render();
    if (await DB.contarPendientes()) ejecutarSync('abrir', true);
    revisarCierreDelDia();
  });
  setInterval(revisarCierreDelDia, 60 * 1000);
}

// ---------- importador CSV (también acepta exportaciones de otras apps) ----------
const ImportadorCSV = {
  parsear(texto) {
    const sep = (texto.split(/\r?\n/)[0].match(/;/g) || []).length > (texto.split(/\r?\n/)[0].match(/,/g) || []).length ? ';'
      : (texto.split(/\r?\n/)[0].includes('\t') ? '\t' : ',');
    const filas = [];
    let fila = [], campo = '', comillas = false;
    for (let i = 0; i < texto.length; i++) {
      const c = texto[i];
      if (comillas) {
        if (c === '"' && texto[i + 1] === '"') { campo += '"'; i++; }
        else if (c === '"') comillas = false;
        else campo += c;
      } else if (c === '"') comillas = true;
      else if (c === sep) { fila.push(campo); campo = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && texto[i + 1] === '\n') i++;
        fila.push(campo); filas.push(fila); fila = []; campo = '';
      } else campo += c;
    }
    if (campo || fila.length) { fila.push(campo); filas.push(fila); }
    return filas.filter((f) => f.some((x) => x.trim() !== ''));
  },
  normal(t) { return String(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9/]/g, ''); },
  ALIAS: {
    id: ['id'],
    fecha: ['fecha', 'date', 'period', 'periodo', 'dia'],
    tipo: ['tipo', 'type', 'incomeexpense', 'ingresogasto', 'ingresos/gastos', 'income/expense', 'ingreso/gasto'],
    monto: ['monto', 'amount', 'valor', 'importe', 'cop', 'cantidad'],
    cuenta: ['cuenta', 'account', 'accounts', 'cuentas'],
    cuenta_destino: ['cuentadestino', 'cuenta_destino', 'destino', 'toaccount'],
    categoria: ['categoria', 'category'],
    subcategoria: ['subcategoria', 'subcategory'],
    nota: ['nota', 'note', 'notas', 'memo'],
    descripcion: ['descripcion', 'description'],
    creado: ['creado'],
    actualizado: ['actualizado'],
    eliminado: ['eliminado'],
  },
  fecha(v) {
    const s = String(v).trim();
    let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
    if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
    m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/); // dd/mm/aaaa (formato colombiano)
    if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    return null;
  },
  monto(v) {
    let s = String(v).replace(/[^\d.,-]/g, '');
    const neg = s.startsWith('-');
    s = s.replace(/-/g, '');
    const ultPunto = s.lastIndexOf('.'), ultComa = s.lastIndexOf(',');
    const dec = Math.max(ultPunto, ultComa);
    // Si el último separador deja 1 o 2 cifras al final, es decimal; si deja 3, es de miles.
    if (dec >= 0 && s.length - dec - 1 <= 2) s = s.slice(0, dec).replace(/[.,]/g, '') + '.' + s.slice(dec + 1);
    else s = s.replace(/[.,]/g, '');
    const n = Math.round(parseFloat(s) || 0);
    return neg ? -n : n;
  },
  tipo(v, monto) {
    const t = this.normal(v);
    if (/transferin|entrada/.test(t)) return 'omitir'; // la otra mitad de una transferencia
    if (/transf/.test(t)) return 'transferencia';
    if (/ingreso|income|inc/.test(t)) return 'ingreso';
    if (/gasto|expense|exp|egreso/.test(t)) return 'gasto';
    if (!t) return monto < 0 ? 'gasto' : null;
    return null;
  },
  hash(s) {
    let h1 = 0x811c9dc5, h2 = 0x01000193;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
      h2 = Math.imul(h2 ^ c, 2246822507) >>> 0;
    }
    return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
  },
  convertir(texto, existentes) {
    const filas = this.parsear(texto);
    if (filas.length < 2) return { movimientos: [], nuevasCuentas: [], nuevasCategorias: { gasto: [], ingreso: [] }, omitidas: 0 };
    const cab = filas[0].map((h) => this.normal(h));
    const idx = {};
    for (const [campo, alias] of Object.entries(this.ALIAS)) {
      const i = cab.findIndex((h) => alias.map((a) => this.normal(a)).includes(h));
      if (i >= 0) idx[campo] = i;
    }
    const movimientos = [], cuentas = new Set(), cats = { gasto: new Set(), ingreso: new Set() };
    const vistos = new Map();
    let omitidas = 0;
    for (const f of filas.slice(1)) {
      const val = (c) => (idx[c] != null ? (f[idx[c]] ?? '').trim() : '');
      const fecha = this.fecha(val('fecha'));
      let monto = this.monto(val('monto'));
      let tipo = this.tipo(val('tipo'), monto);
      if (tipo === 'omitir') continue;
      if (!fecha || !monto || !tipo) { omitidas++; continue; }
      monto = Math.abs(monto);
      const cuenta = val('cuenta') || 'Efectivo';
      // Algunas apps ponen la cuenta de destino de una transferencia en la columna de categoría.
      const destino = val('cuenta_destino') || (tipo === 'transferencia' ? val('categoria') : '');
      if (tipo === 'transferencia' && (!destino || destino === cuenta)) { omitidas++; continue; }
      let categoria = tipo === 'transferencia' ? 'Transferencia' : (val('categoria') || (tipo === 'gasto' ? 'Otros gastos' : 'Otros ingresos'));
      const nota = [val('nota'), val('subcategoria'), val('descripcion')].filter(Boolean).join(' · ');
      let id = val('id');
      if (!id) {
        const clave = [fecha, tipo, monto, cuenta, destino, categoria, nota].join('|');
        const n = (vistos.get(clave) || 0) + 1;
        vistos.set(clave, n);
        id = 'imp-' + this.hash(clave + '|' + n);
      }
      const previo = existentes.get(id);
      const actualizado = val('actualizado');
      if (previo && (!actualizado || (previo.actualizado || '') >= actualizado)) continue;
      cuentas.add(cuenta);
      if (destino) cuentas.add(destino);
      if (tipo !== 'transferencia') cats[tipo].add(categoria);
      movimientos.push({
        id, fecha, tipo, monto, cuenta,
        cuentaDestino: tipo === 'transferencia' ? destino : '',
        categoria, nota,
        creado: val('creado') || new Date().toISOString(),
        actualizado: actualizado || '',
        eliminado: /^(true|verdadero|1|si|sí)$/i.test(val('eliminado')),
      });
    }
    return { movimientos, nuevasCuentas: [...cuentas], nuevasCategorias: { gasto: [...cats.gasto], ingreso: [...cats.ingreso] }, omitidas };
  },
};

// ---------- inicio ----------
async function iniciar() {
  await cargar();
  conectarEventos();
  render();
  if ('serviceWorker' in navigator) {
    try {
      await navigator.serviceWorker.register('sw.js');
      registrarSyncPeriodico();
    } catch (e) { console.warn('Service worker no registrado', e); }
  }
  if (await DB.contarPendientes()) ejecutarSync('abrir', true);
  revisarCierreDelDia();
}

iniciar();
