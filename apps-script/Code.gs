/**
 * Mis Finanzas: recibe los movimientos de la app del celular y arma el dashboard.
 *
 * Uso:
 * 1. En una hoja nueva de Google Sheets: Extensiones > Apps Script, pega este archivo.
 * 2. Ejecuta la función configurar() y autoriza. En el registro de ejecución sale el token.
 * 3. Implementar > Nueva implementación > App web. Ejecutar como: Yo. Acceso: Cualquier usuario.
 * 4. Copia la URL que termina en /exec y el token en Ajustes de la app.
 */

const HOJA_MOV = 'Movimientos';
const HOJA_CUENTAS = 'Cuentas';
const HOJA_CATS = 'Categorias';
const HOJA_PRESUP = 'Presupuesto';
const HOJA_DASH = 'Dashboard';
const COLS = ['id', 'fecha', 'tipo', 'monto', 'cuenta', 'cuenta_destino', 'categoria', 'nota', 'creado', 'actualizado', 'eliminado', 'mes'];
const ZONA = 'America/Bogota';

// Paleta del libro
const COLOR = {
  marino: '#1B2A41',     // barra de título y encabezados de tablas de datos
  azul: '#2E5A88',       // títulos de sección
  azulClaro: '#E8EEF5',  // encabezados de columnas en el dashboard
  fondo: '#F5F7FA',      // bandas y etiquetas
  borde: '#D9DEE5',
  texto: '#1F2933',
  tenue: '#6B7785',
  verde: '#1E8449',
  rojo: '#C0392B',
  rojoClaro: '#FADBD8',
  entrada: '#FFF4CC',    // celdas que tú llenas
  teal: '#0F766E',
};
const FUENTE = 'Roboto';

// ---------------- menú ----------------
function onOpen() {
  SpreadsheetApp.getUi().createMenu('Finanzas')
    .addItem('Configurar o reparar la hoja', 'configurar')
    .addItem('Ver token de la app', 'verToken')
    .addItem('Cambiar token', 'nuevoToken')
    .addToUi();
}

function _avisar(texto) {
  Logger.log(texto);
  try { SpreadsheetApp.getUi().alert(texto); } catch (e) { /* ejecutado desde el editor */ }
}

function verToken() {
  const t = PropertiesService.getScriptProperties().getProperty('TOKEN');
  _avisar(t ? 'Token de la app: ' + t : 'Aún no hay token. Ejecuta configurar().');
}

function nuevoToken() {
  const t = Utilities.getUuid().replace(/-/g, '');
  PropertiesService.getScriptProperties().setProperty('TOKEN', t);
  _avisar('Nuevo token (ponlo también en la app): ' + t);
}

// ---------------- endpoints ----------------
function doGet() {
  return _json({ ok: true, app: 'mis-finanzas', mensaje: 'Funciona. La app usa POST.' });
}

function doPost(e) {
  let datos;
  try { datos = JSON.parse(e.postData.contents); } catch (err) { return _json({ ok: false, error: 'JSON inválido' }); }
  const token = PropertiesService.getScriptProperties().getProperty('TOKEN');
  if (!token || datos.token !== token) return _json({ ok: false, error: 'Token incorrecto' });

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) return _json({ ok: false, error: 'El Sheet está ocupado, intenta de nuevo' });
  try {
    if (datos.accion === 'ping') return _json({ ok: true, hora: new Date().toISOString() });
    if (datos.accion === 'sync') return _json(_sync(datos));
    if (datos.accion === 'descargar') return _json(_descargar());
    return _json({ ok: false, error: 'Acción desconocida' });
  } catch (err) {
    return _json({ ok: false, error: String(err && err.message || err) });
  } finally {
    lock.releaseLock();
  }
}

function _json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// ---------------- sincronización ----------------
function _hoja(nombre) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let h = ss.getSheetByName(nombre);
  if (!h) { configurar(); h = ss.getSheetByName(nombre); }
  return h;
}

// Mediodía UTC: la fecha queda en el mismo día en cualquier zona horaria de América.
function _fecha(iso) {
  const p = String(iso).split('-').map(Number);
  return new Date(Date.UTC(p[0], p[1] - 1, p[2], 12));
}

// Evita que un texto que empieza por = + - @ se interprete como fórmula.
function _texto(v) {
  const s = String(v == null ? '' : v);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function _fila(m) {
  return [
    String(m.id), _fecha(m.fecha), m.tipo, Number(m.monto) || 0, _texto(m.cuenta), _texto(m.cuentaDestino),
    _texto(m.categoria), _texto(m.nota), String(m.creado || ''), String(m.actualizado || ''), m.eliminado === true, String(m.fecha).slice(0, 7),
  ];
}

function _valido(m) {
  return m && m.id && /^\d{4}-\d{2}-\d{2}$/.test(m.fecha) &&
    ['gasto', 'ingreso', 'transferencia'].indexOf(m.tipo) >= 0 && Number(m.monto) > 0;
}

function _sync(datos) {
  const hoja = _hoja(HOJA_MOV);
  const movs = datos.movimientos || [];
  const aceptados = [];
  const rechazados = [];

  if (movs.length) {
    const ultima = hoja.getLastRow();
    const existentes = {};
    if (ultima > 1) {
      const valores = hoja.getRange(2, 1, ultima - 1, 10).getValues();
      valores.forEach(function (v, i) { if (v[0]) existentes[String(v[0])] = { fila: i + 2, actualizado: String(v[9] || '') }; });
    }
    const nuevas = [];
    const yaEnLote = {};
    movs.forEach(function (m) {
      if (!_valido(m)) { rechazados.push(m && m.id); return; }
      const previo = existentes[m.id];
      if (previo) {
        // Gana la versión más reciente; si el Sheet ya la tiene, igual cuenta como recibida.
        if (String(m.actualizado || '') > previo.actualizado) {
          hoja.getRange(previo.fila, 1, 1, COLS.length).setValues([_fila(m)]);
          previo.actualizado = String(m.actualizado || '');
        }
      } else if (!yaEnLote[m.id]) {
        yaEnLote[m.id] = true;
        nuevas.push(_fila(m));
      }
      aceptados.push(m.id);
    });
    if (nuevas.length) {
      const falta = hoja.getLastRow() + nuevas.length - hoja.getMaxRows();
      if (falta > 0) hoja.insertRowsAfter(hoja.getMaxRows(), falta + 500);
      hoja.getRange(hoja.getLastRow() + 1, 1, nuevas.length, COLS.length).setValues(nuevas);
    }
  }

  if (datos.cuentas) _guardarCuentas(datos.cuentas);
  if (datos.categorias) _guardarCategorias(datos.categorias);

  PropertiesService.getScriptProperties().setProperty('ULTIMO_SYNC', new Date().toISOString());
  return { ok: true, aceptados: aceptados, rechazados: rechazados };
}

function _guardarCuentas(cuentas) {
  const h = _hoja(HOJA_CUENTAS);
  if (h.getRange(1, 4).getValue() !== 'en_saldo_general') h.getRange(1, 4).setValue('en_saldo_general').setFontWeight('bold');
  if (h.getLastRow() > 1) h.getRange(2, 1, h.getLastRow() - 1, 4).clearContent();
  if (cuentas.length) {
    h.getRange(2, 1, cuentas.length, 4).setValues(cuentas.map(function (c) {
      return [_texto(c.nombre), c.tipo || '', Number(c.saldoInicial) || 0, c.enTotal === false ? 'no' : 'sí'];
    }));
  }
}

function _guardarCategorias(cats) {
  const h = _hoja(HOJA_CATS);
  if (h.getLastRow() > 1) h.getRange(2, 1, h.getLastRow() - 1, 2).clearContent();
  const filas = [];
  (cats.gasto || []).forEach(function (c) { filas.push(['gasto', c]); });
  (cats.ingreso || []).forEach(function (c) { filas.push(['ingreso', c]); });
  if (filas.length) h.getRange(2, 1, filas.length, 2).setValues(filas);

  // Agrega al presupuesto las categorías de gasto nuevas, sin tocar los montos que ya pusiste.
  const p = _hoja(HOJA_PRESUP);
  const ya = {};
  if (p.getLastRow() > 1) p.getRange(2, 1, p.getLastRow() - 1, 1).getValues().forEach(function (v) { ya[v[0]] = true; });
  const faltan = (cats.gasto || []).filter(function (c) { return !ya[c]; }).map(function (c) { return [c, '']; });
  if (faltan.length) p.getRange(p.getLastRow() + 1, 1, faltan.length, 2).setValues(faltan);
}

function _descargar() {
  const tz = SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone();
  const h = _hoja(HOJA_MOV);
  const movimientos = [];
  if (h.getLastRow() > 1) {
    h.getRange(2, 1, h.getLastRow() - 1, COLS.length).getValues().forEach(function (v) {
      if (!v[0]) return;
      movimientos.push({
        id: String(v[0]),
        fecha: v[1] instanceof Date ? Utilities.formatDate(v[1], tz, 'yyyy-MM-dd') : String(v[1]).slice(0, 10),
        tipo: v[2], monto: Number(v[3]) || 0, cuenta: v[4], cuentaDestino: v[5], categoria: v[6], nota: v[7],
        creado: String(v[8]), actualizado: String(v[9]), eliminado: v[10] === true,
      });
    });
  }
  const cuentas = [];
  const hc = _hoja(HOJA_CUENTAS);
  if (hc.getLastRow() > 1) {
    hc.getRange(2, 1, hc.getLastRow() - 1, 4).getValues().forEach(function (v) {
      if (v[0]) cuentas.push({ nombre: String(v[0]), tipo: String(v[1] || 'otro'), saldoInicial: Number(v[2]) || 0, enTotal: v[3] !== 'no' });
    });
  }
  const categorias = { gasto: [], ingreso: [] };
  const hk = _hoja(HOJA_CATS);
  if (hk.getLastRow() > 1) {
    hk.getRange(2, 1, hk.getLastRow() - 1, 2).getValues().forEach(function (v) {
      if (v[1] && categorias[v[0]]) categorias[v[0]].push(String(v[1]));
    });
  }
  return { ok: true, movimientos: movimientos, cuentas: cuentas, categorias: categorias };
}

// ---------------- estructura y dashboard ----------------
function configurar() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  ss.setSpreadsheetTimeZone(ZONA);
  // Las fórmulas se escriben con sintaxis en inglés (comas); al final se vuelve a español de Colombia.
  ss.setSpreadsheetLocale('en_US');
  SpreadsheetApp.flush();

  const mov = _crear(ss, HOJA_MOV, COLS);
  mov.getRange('A:A').setNumberFormat('@');
  mov.getRange('I:J').setNumberFormat('@');
  mov.getRange('L:L').setNumberFormat('@');
  mov.getRange('B:B').setNumberFormat('yyyy-mm-dd');
  mov.getRange('D:D').setNumberFormat('$#,##0');
  mov.setFrozenRows(1);

  const cuentas = _crear(ss, HOJA_CUENTAS, ['cuenta', 'tipo', 'saldo_inicial', 'en_saldo_general']);
  cuentas.getRange('C:C').setNumberFormat('$#,##0;-$#,##0');
  _crear(ss, HOJA_CATS, ['tipo', 'categoria']);
  const presup = _crear(ss, HOJA_PRESUP, ['categoria', 'presupuesto_mensual']);
  presup.getRange('B:B').setNumberFormat('$#,##0');
  presup.getRange('D1').setValue('Escribe en la columna B cuánto quieres gastar al mes en cada categoría.');

  _dashboard(ss);
  _estiloHojas(ss);

  const hoja1 = ss.getSheetByName('Hoja 1') || ss.getSheetByName('Sheet1');
  if (hoja1 && hoja1.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(hoja1);

  SpreadsheetApp.flush();
  ss.setSpreadsheetLocale('es_CO');

  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('TOKEN')) props.setProperty('TOKEN', Utilities.getUuid().replace(/-/g, ''));
  _avisar('Hoja lista. Token de la app: ' + props.getProperty('TOKEN'));
}

function _crear(ss, nombre, encabezados) {
  let h = ss.getSheetByName(nombre);
  if (!h) h = ss.insertSheet(nombre);
  h.getRange(1, 1, 1, encabezados.length).setValues([encabezados]).setFontWeight('bold');
  return h;
}

// Rango de una columna de Movimientos, por ejemplo M('D') => Movimientos!$D$2:$D
function M(col) { return HOJA_MOV + '!$' + col + '$2:$' + col; }

// Saldo de la cuenta c (nombre en una variable de LAMBDA) hasta antes de la fecha fin ('' = todo).
function _saldoCuenta(c, fin) {
  const antes = fin ? ',' + M('B') + ',"<"&' + fin : '';
  const suma = function (tipo, col) {
    return 'SUMIFS(' + M('D') + ',' + M('C') + ',"' + tipo + '",' + M(col) + ',' + c + ',' + M('K') + ',FALSE' + antes + ')';
  };
  return 'IFERROR(VLOOKUP(' + c + ',' + HOJA_CUENTAS + '!$A:$C,3,FALSE),0)' +
    '+' + suma('ingreso', 'E') + '-' + suma('gasto', 'E') + '-' + suma('transferencia', 'E') + '+' + suma('transferencia', 'F');
}

// Suma de montos del tipo dado entre dos fechas (inicio incluido, fin excluido).
function _sumaEntre(tipo, ini, fin) {
  return 'SUMIFS(' + M('D') + ',' + M('C') + ',"' + tipo + '",' + M('K') + ',FALSE,' +
    M('B') + ',">="&' + ini + ',' + M('B') + ',"<"&' + fin + ')';
}

function _dashboard(ss) {
  let d = ss.getSheetByName(HOJA_DASH);
  if (d) { d.getCharts().forEach(function (c) { d.removeChart(c); }); d.clear(); }
  else d = ss.insertSheet(HOJA_DASH, 0);
  ss.setActiveSheet(d);
  ss.moveActiveSheet(1);

  const INI = '$B$3';
  const FIN = 'EDATE($B$3,1)';
  const dinero = '$#,##0;-$#,##0';

  d.getRange('A1').setValue('Dashboard financiero').setFontSize(16).setFontWeight('bold');
  d.getRange('A3').setValue('Mes (cambia la fecha)');
  d.getRange('B3').setFormula('=DATE(YEAR(TODAY()),MONTH(TODAY()),1)').setNumberFormat('mmmm yyyy')
    .setBackground('#fff4cc').setNote('Escribe cualquier fecha del mes que quieres ver, por ejemplo 2026-11-01. Para volver al mes actual pon =DATE(YEAR(TODAY()),MONTH(TODAY()),1)');

  // KPIs
  const kpis = [
    ['Ingresos del mes', '=' + _sumaEntre('ingreso', INI, FIN), dinero],
    ['Gastos del mes', '=' + _sumaEntre('gasto', INI, FIN), dinero],
    ['Balance del mes', '=B5-B6', dinero],
    ['Tasa de ahorro', '=IF(B5=0,"",B7/B5)', '0%'],
    ['Gasto diario promedio', '=IF(B6=0,0,B6/IF(AND(YEAR(TODAY())=YEAR(B3),MONTH(TODAY())=MONTH(B3)),DAY(TODAY()),DAY(EOMONTH(B3,0))))', dinero],
    ['Saldo general hoy', '=SUMIFS(J5:J29,K5:K29,"sí")', dinero],
    ['Presupuesto del mes', '=SUM(' + HOJA_PRESUP + '!B2:B)', dinero],
    ['Presupuesto usado', '=IF(B11=0,"",B6/B11)', '0%'],
    ['Con todas las cuentas', '=SUM(J5:J29)', dinero],
  ];
  kpis.forEach(function (k, i) {
    d.getRange(5 + i, 1).setValue(k[0]);
    d.getRange(5 + i, 2).setFormula(k[1]).setNumberFormat(k[2]).setFontWeight('bold');
  });

  // Gasto por categoría del mes, ordenado, con presupuesto
  d.getRange('D3').setValue('Gasto por categoría del mes').setFontWeight('bold');
  d.getRange('D4:G4').setValues([['Categoría', 'Gasto', 'Presupuesto', '% usado']]).setFontWeight('bold');
  d.getRange('D5').setFormula(
    '=IFERROR(LET(cats,UNIQUE(FILTER(' + M('G') + ',' + M('C') + '="gasto",' + M('K') + '=FALSE,' +
    M('B') + '>=' + INI + ',' + M('B') + '<' + FIN + ')),' +
    'tot,MAP(cats,LAMBDA(c,SUMIFS(' + M('D') + ',' + M('G') + ',c,' + M('C') + ',"gasto",' + M('K') + ',FALSE,' +
    M('B') + ',">="&' + INI + ',' + M('B') + ',"<"&' + FIN + '))),' +
    'SORT(HSTACK(cats,tot),2,FALSE)),"Sin gastos este mes")');
  d.getRange('F5').setFormula('=ARRAYFORMULA(IF(D5:D29="","",IFERROR(VLOOKUP(D5:D29,' + HOJA_PRESUP + '!A:B,2,FALSE),"")))');
  d.getRange('G5').setFormula('=ARRAYFORMULA(IF(D5:D29="","",IFERROR(IF(F5:F29>0,E5:E29/F5:F29,""),"")))');
  d.getRange('E5:F29').setNumberFormat(dinero);
  d.getRange('G5:G29').setNumberFormat('0%');

  // Saldo por cuenta
  d.getRange('I3').setValue('Saldo por cuenta (hoy)').setFontWeight('bold');
  d.getRange('I4:K4').setValues([['Cuenta', 'Saldo', 'En saldo general']]).setFontWeight('bold');
  d.getRange('I5').setFormula(
    '=IFERROR(LET(n,FILTER(' + HOJA_CUENTAS + '!A2:A,' + HOJA_CUENTAS + '!A2:A<>""),' +
    's,MAP(n,LAMBDA(c,' + _saldoCuenta('c', '') + ')),' +
    'inc,MAP(n,LAMBDA(c,IF(IFERROR(VLOOKUP(c,' + HOJA_CUENTAS + '!A:D,4,FALSE),"")="no","no","sí"))),' +
    'HSTACK(n,s,inc)),"Sin cuentas aún")');
  d.getRange('J5:J29').setNumberFormat(dinero);

  // Últimos 12 meses
  const fila0 = 32;
  d.getRange(fila0 - 1, 1).setValue('Últimos 12 meses').setFontWeight('bold');
  d.getRange(fila0, 1, 1, 6).setValues([['Mes', 'Ingresos', 'Gastos', 'Balance', 'Ahorro %', 'Saldo general al cierre']]).setFontWeight('bold');
  for (let i = 0; i < 12; i++) {
    const r = fila0 + 1 + i;
    const a = '$A' + r;
    d.getRange(r, 1).setFormula('=EDATE(' + INI + ',' + (i - 11) + ')');
    d.getRange(r, 2).setFormula('=' + _sumaEntre('ingreso', a, 'EDATE(' + a + ',1)'));
    d.getRange(r, 3).setFormula('=' + _sumaEntre('gasto', a, 'EDATE(' + a + ',1)'));
    d.getRange(r, 4).setFormula('=B' + r + '-C' + r);
    d.getRange(r, 5).setFormula('=IF(B' + r + '=0,"",D' + r + '/B' + r + ')');
    // Solo las cuentas que cuentan para el saldo general.
    d.getRange(r, 6).setFormula('=IFERROR(LET(n,FILTER(' + HOJA_CUENTAS + '!$A$2:$A,' + HOJA_CUENTAS + '!$A$2:$A<>"",' +
      HOJA_CUENTAS + '!$D$2:$D<>"no"),SUM(MAP(n,LAMBDA(c,' + _saldoCuenta('c', 'EDATE(' + a + ',1)') + ')))),0)');
  }
  const ultimaFila = fila0 + 12;
  d.getRange(fila0 + 1, 1, 12, 1).setNumberFormat('mmm yyyy');
  d.getRange(fila0 + 1, 2, 12, 3).setNumberFormat(dinero);
  d.getRange(fila0 + 1, 5, 12, 1).setNumberFormat('0%');
  d.getRange(fila0 + 1, 6, 12, 1).setNumberFormat(dinero);

  // Últimos movimientos
  d.getRange('L3').setValue('Últimos 15 movimientos').setFontWeight('bold');
  d.getRange('L4:Q4').setValues([['Fecha', 'Tipo', 'Monto', 'Cuenta', 'Categoría', 'Nota']]).setFontWeight('bold');
  d.getRange('L5').setFormula('=IFERROR(ARRAY_CONSTRAIN(SORT(FILTER({' + M('B') + ',' + M('C') + ',' + M('D') + ',' +
    M('E') + ',' + M('G') + ',' + M('H') + '},' + M('A') + '<>"",' + M('K') + '=FALSE),1,FALSE),15,6),"")');
  d.getRange('L5:L19').setNumberFormat('yyyy-mm-dd');
  d.getRange('N5:N19').setNumberFormat(dinero);

  // Gráficos
  const titulo = { color: COLOR.marino, fontName: FUENTE, fontSize: 13, bold: true };
  const base = function (b) {
    return b.setOption('titleTextStyle', titulo).setOption('fontName', FUENTE)
      .setOption('backgroundColor', '#FFFFFF').setNumHeaders(1);
  };
  d.insertChart(base(d.newChart().setChartType(Charts.ChartType.PIE).addRange(d.getRange('D4:E29')))
    .setOption('title', 'Gasto por categoría del mes').setOption('pieHole', 0.45)
    .setOption('colors', ['#1B2A41', '#2E5A88', '#0F766E', '#5B8DB8', '#7FB3A6', '#C9A227', '#B5651D', '#8E6C8A', '#9AA5B1', '#C0392B'])
    .setOption('legend', { position: 'right', textStyle: { color: COLOR.texto, fontSize: 11 } })
    .setPosition(47, 1, 0, 0).setOption('width', 520).setOption('height', 320).build());

  d.insertChart(base(d.newChart().setChartType(Charts.ChartType.COLUMN).addRange(d.getRange(fila0, 1, 13, 3)))
    .setOption('title', 'Ingresos vs gastos por mes')
    .setOption('colors', [COLOR.verde, COLOR.rojo])
    .setOption('legend', { position: 'top', textStyle: { color: COLOR.texto } })
    .setOption('vAxis', { format: 'short', gridlines: { color: COLOR.borde } })
    .setPosition(47, 7, 0, 0).setOption('width', 600).setOption('height', 320).build());

  d.insertChart(base(d.newChart().setChartType(Charts.ChartType.AREA)
    .addRange(d.getRange(fila0, 1, 13, 1)).addRange(d.getRange(fila0, 6, 13, 1)))
    .setOption('title', 'Tendencia del saldo general')
    .setOption('colors', [COLOR.teal]).setOption('legend', { position: 'none' })
    .setOption('vAxis', { format: 'short', gridlines: { color: COLOR.borde } })
    .setPosition(65, 1, 0, 0).setOption('width', 520).setOption('height', 300).build());

  d.insertChart(base(d.newChart().setChartType(Charts.ChartType.BAR).addRange(d.getRange('I4:J29')))
    .setOption('title', 'Saldo por cuenta')
    .setOption('colors', [COLOR.azul]).setOption('legend', { position: 'none' })
    .setOption('hAxis', { format: 'short', gridlines: { color: COLOR.borde } })
    .setPosition(65, 7, 0, 0).setOption('width', 600).setOption('height', 300).build());

  _estiloDashboard(d, fila0);
  return ultimaFila;
}


// ---------------- estilo ----------------
function _seccion(rango, texto) {
  rango.breakApart().merge();
  rango.getCell(1, 1).setValue(texto);
  rango.setBackground(COLOR.azul).setFontColor('#FFFFFF').setFontWeight('bold').setFontSize(11)
    .setVerticalAlignment('middle').setHorizontalAlignment('left');
}

function _encabezado(rango) {
  rango.setBackground(COLOR.azulClaro).setFontColor(COLOR.marino).setFontWeight('bold').setFontSize(10)
    .setBorder(null, null, true, null, null, null, COLOR.azul, SpreadsheetApp.BorderStyle.SOLID_MEDIUM);
}

function _cuerpo(rango) {
  rango.setBorder(null, null, null, null, null, true, COLOR.borde, SpreadsheetApp.BorderStyle.SOLID);
}

function _estiloDashboard(d, fila0) {
  d.setHiddenGridlines(true);
  d.setTabColor(COLOR.marino);
  d.getRange(1, 1, d.getMaxRows(), d.getMaxColumns())
    .setFontFamily(FUENTE).setFontSize(10).setFontColor(COLOR.texto).setVerticalAlignment('middle');

  // Barra de título
  const barra = d.getRange('A1:Q1');
  barra.breakApart().merge().setValue('MIS FINANZAS  ·  Dashboard financiero')
    .setBackground(COLOR.marino).setFontColor('#FFFFFF').setFontSize(18).setFontWeight('bold')
    .setHorizontalAlignment('left');
  d.setRowHeight(1, 48);
  d.getRange('A2:Q2').breakApart().merge()
    .setValue('Datos sincronizados desde la app. Cambia el mes en la celda amarilla.')
    .setFontColor(COLOR.tenue).setFontStyle('italic').setBackground(COLOR.fondo);
  d.setRowHeight(2, 24);

  // Selector de mes
  d.getRange('A3').setFontWeight('bold').setFontColor(COLOR.marino);
  d.getRange('B3').setBackground(COLOR.entrada).setFontWeight('bold').setHorizontalAlignment('center')
    .setBorder(true, true, true, true, null, null, '#C9A227', SpreadsheetApp.BorderStyle.SOLID);
  d.setRowHeight(3, 30);

  // Secciones
  _seccion(d.getRange('D3:G3'), 'GASTO POR CATEGORÍA DEL MES');
  _seccion(d.getRange('I3:K3'), 'SALDO POR CUENTA (HOY)');
  _seccion(d.getRange('L3:Q3'), 'ÚLTIMOS 15 MOVIMIENTOS');
  _seccion(d.getRange('A4:B4'), 'INDICADORES DEL MES');
  _seccion(d.getRange(fila0 - 1, 1, 1, 6), 'ÚLTIMOS 12 MESES');
  d.getRange(46, 1, 1, 17).breakApart().merge().setValue('GRÁFICOS')
    .setBackground(COLOR.azul).setFontColor('#FFFFFF').setFontWeight('bold');

  // Encabezados de columnas
  _encabezado(d.getRange('D4:G4'));
  _encabezado(d.getRange('I4:K4'));
  _encabezado(d.getRange('L4:Q4'));
  _encabezado(d.getRange(fila0, 1, 1, 6));
  d.setRowHeight(4, 26);

  // Indicadores: etiqueta gris, valor grande
  const etiquetas = d.getRange('A5:A13');
  etiquetas.setBackground(COLOR.fondo).setFontColor(COLOR.tenue);
  const valores = d.getRange('B5:B13');
  valores.setFontSize(12).setFontWeight('bold').setHorizontalAlignment('right');
  d.getRange('A10:B10').setBackground(COLOR.azulClaro);
  d.getRange('B10').setFontSize(14).setFontColor(COLOR.marino);
  _cuerpo(d.getRange('A5:B13'));
  d.getRange('A5:B13').setBorder(true, true, true, true, null, null, COLOR.borde, SpreadsheetApp.BorderStyle.SOLID);
  for (let r = 5; r <= 13; r++) d.setRowHeight(r, 26);

  // Cuerpos de tablas
  _cuerpo(d.getRange('D5:G29'));
  _cuerpo(d.getRange('I5:K29'));
  _cuerpo(d.getRange('L5:Q19'));
  _cuerpo(d.getRange(fila0 + 1, 1, 12, 6));
  d.getRange('K5:K29').setHorizontalAlignment('center').setFontColor(COLOR.tenue);
  d.getRange('M5:M19').setFontColor(COLOR.tenue);
  d.getRange(fila0 + 1, 1, 12, 1).setFontColor(COLOR.marino).setFontWeight('bold');

  // Reglas de color
  const neg = function (rango) {
    return SpreadsheetApp.newConditionalFormatRule().whenNumberLessThan(0).setFontColor(COLOR.rojo).setRanges([rango]).build();
  };
  const pos = function (rango) {
    return SpreadsheetApp.newConditionalFormatRule().whenNumberGreaterThan(0).setFontColor(COLOR.verde).setRanges([rango]).build();
  };
  d.setConditionalFormatRules([
    SpreadsheetApp.newConditionalFormatRule().whenNumberGreaterThan(1)
      .setBackground(COLOR.rojoClaro).setFontColor(COLOR.rojo).setBold(true).setRanges([d.getRange('G5:G29')]).build(),
    SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo('no')
      .setFontColor(COLOR.rojo).setRanges([d.getRange('K5:K29')]).build(),
    SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo('gasto')
      .setFontColor(COLOR.rojo).setRanges([d.getRange('M5:M19')]).build(),
    SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo('ingreso')
      .setFontColor(COLOR.verde).setRanges([d.getRange('M5:M19')]).build(),
    neg(d.getRange('B7')), pos(d.getRange('B7')),
    neg(d.getRange('J5:J29')), neg(d.getRange('B10')), neg(d.getRange('B13')),
    neg(d.getRange(fila0 + 1, 4, 12, 1)), pos(d.getRange(fila0 + 1, 4, 12, 1)),
    neg(d.getRange(fila0 + 1, 6, 12, 1)),
  ]);
  d.getRange(fila0 + 1, 2, 12, 1).setFontColor(COLOR.verde);
  d.getRange(fila0 + 1, 3, 12, 1).setFontColor(COLOR.rojo);

  // Anchos
  d.setColumnWidth(1, 200);
  d.setColumnWidth(2, 140);
  d.setColumnWidth(3, 120);
  d.setColumnWidth(4, 160);
  d.setColumnWidths(5, 2, 115);
  d.setColumnWidth(7, 80);
  d.setColumnWidth(8, 24);
  d.setColumnWidth(9, 150);
  d.setColumnWidth(10, 125);
  d.setColumnWidth(11, 115);
  d.setColumnWidth(12, 95);
  d.setColumnWidth(13, 95);
  d.setColumnWidth(14, 110);
  d.setColumnWidths(15, 2, 120);
  d.setColumnWidth(17, 200);
  d.setFrozenRows(2);
}

function _estiloTabla(h, nCols, anchos) {
  h.setTabColor(COLOR.azul);
  const filas = h.getMaxRows();
  h.getRange(1, 1, filas, h.getMaxColumns()).setFontFamily(FUENTE).setFontSize(10).setFontColor(COLOR.texto);
  h.getBandings().forEach(function (b) { b.remove(); });
  const banda = h.getRange(1, 1, filas, nCols).applyRowBanding(SpreadsheetApp.BandingTheme.LIGHT_GREY, true, false);
  banda.setHeaderRowColor(COLOR.marino).setFirstRowColor('#FFFFFF').setSecondRowColor(COLOR.fondo);
  h.getRange(1, 1, 1, nCols).setFontColor('#FFFFFF').setFontWeight('bold').setVerticalAlignment('middle');
  h.setRowHeight(1, 30);
  h.setFrozenRows(1);
  (anchos || []).forEach(function (w, i) { if (w) h.setColumnWidth(i + 1, w); });
}

function _estiloHojas(ss) {
  const mov = ss.getSheetByName(HOJA_MOV);
  _estiloTabla(mov, COLS.length, [90, 95, 105, 115, 125, 125, 140, 240, 90, 90, 80, 75]);
  // Columnas técnicas (id, fechas de registro, mes) en gris para que no distraigan.
  [1, 9, 10, 12].forEach(function (c) { mov.getRange(2, c, mov.getMaxRows() - 1, 1).setFontColor(COLOR.tenue).setFontSize(8); });
  mov.setConditionalFormatRules([
    SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo('gasto').setFontColor(COLOR.rojo).setRanges([mov.getRange('C2:C')]).build(),
    SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo('ingreso').setFontColor(COLOR.verde).setRanges([mov.getRange('C2:C')]).build(),
    SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=$K2=TRUE')
      .setFontColor('#A0A8B2').setStrikethrough(true).setRanges([mov.getRange('A2:L')]).build(),
  ]);

  _estiloTabla(ss.getSheetByName(HOJA_CUENTAS), 4, [170, 110, 130, 150]);
  _estiloTabla(ss.getSheetByName(HOJA_CATS), 2, [110, 200]);

  const p = ss.getSheetByName(HOJA_PRESUP);
  _estiloTabla(p, 2, [200, 180]);
  p.getRange('B2:B60').setBackground(COLOR.entrada);
  p.getRange('D1').setFontColor(COLOR.tenue).setFontStyle('italic');
  p.setColumnWidth(3, 24);
}
