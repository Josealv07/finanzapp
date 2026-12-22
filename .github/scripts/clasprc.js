// Convierte el secreto CLASPRC_JSON al formato que entiende clasp 2.4.2 y lo guarda en ~/.clasprc.json.
// Acepta el archivo de clasp 2 o de clasp 3, con o sin BOM, comillas sobrantes o en base64.
// Solo imprime diagnósticos sin valores.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const CLIENTE_CLASP = '1072944905499-vm2v2i5dvn0a0d2o4ca36i1vge8cvbn0.apps.googleusercontent.com';

function fallar(msg) {
  console.log(`::error::${msg}`);
  process.exit(1);
}

function leer(texto) {
  let t = String(texto || '').replace(/^\uFEFF/, '').trim();
  if (/^'.*'$/s.test(t)) t = t.slice(1, -1).trim();
  const intentos = [t];
  if (!t.startsWith('{') && /^[A-Za-z0-9+/=\s]+$/.test(t)) {
    try { intentos.push(Buffer.from(t, 'base64').toString('utf8').replace(/^\uFEFF/, '').trim()); } catch (e) { /* nada */ }
  }
  for (const c of intentos) {
    try {
      let v = JSON.parse(c);
      if (typeof v === 'string') v = JSON.parse(v);
      if (v && typeof v === 'object') return v;
    } catch (e) { /* sigue */ }
  }
  const inicio = t.charAt(0) || '(vacío)';
  fallar(`CLASPRC_JSON no es un JSON válido (largo ${t.length}, empieza con "${inicio}"). Pega el contenido completo de .clasprc.json, desde { hasta }.`);
}

const rc = leer(process.env.CLASPRC_JSON);
let salida;

if (rc.token && rc.token.refresh_token) {
  console.log('Formato detectado: clasp 2.');
  salida = rc;
} else if (rc.tokens && typeof rc.tokens === 'object') {
  const nombre = rc.tokens.default ? 'default' : Object.keys(rc.tokens)[0];
  const t = rc.tokens[nombre] || {};
  console.log(`Formato detectado: clasp 3 (usuario "${nombre}").`);
  if (!t.refresh_token) fallar('El archivo de clasp 3 no trae refresh_token. Vuelve a ejecutar clasp login.');
  const token = {
    access_token: t.access_token || '',
    refresh_token: t.refresh_token,
    scope: t.scope,
    token_type: t.token_type || 'Bearer',
    expiry_date: t.expiry_date || 1,
  };
  if (!t.client_id || t.client_id === CLIENTE_CLASP) {
    salida = { token, isLocalCreds: false };
  } else {
    fallar('Este login usa un cliente OAuth propio. Haz "clasp logout" y luego "clasp login" sin --creds.');
  }
} else if (rc.refresh_token) {
  console.log('Formato detectado: token suelto.');
  salida = { token: rc, isLocalCreds: false };
} else {
  fallar('CLASPRC_JSON no tiene token ni tokens. Vuelve a ejecutar clasp login y copia el archivo .clasprc.json completo.');
}

const destino = path.join(os.homedir(), '.clasprc.json');
fs.writeFileSync(destino, JSON.stringify(salida), { mode: 0o600 });
console.log('Credenciales listas.');
