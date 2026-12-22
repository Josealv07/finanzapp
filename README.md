# finanzapp

App de finanzas personales (PWA) que se publica con GitHub Pages desde la raíz de `main`.

## Apps Script automático

`apps-script/` tiene el código del Sheet "Mis Finanzas". Cada push a `main` que cambie esa carpeta
lo sube al proyecto de Apps Script y actualiza el despliegue existente (la URL `/exec` no cambia),
con el workflow `.github/workflows/apps-script.yml`.

Configuración (una vez):

1. Activa la API de Apps Script en https://script.google.com/home/usersettings
2. En tu computador: `npm install -g @google/clasp` y luego `clasp login` (sirve la versión 2 o 3).
3. En GitHub, Settings > Secrets and variables > Actions, crea:
   - `CLASPRC_JSON`: todo el contenido del archivo `.clasprc.json` de tu carpeta de usuario.
   - `SCRIPT_ID`: Apps Script > Configuración del proyecto > ID de secuencia de comandos.
   - `DEPLOYMENT_ID`: lo que va entre `/s/` y `/exec` en la URL de la app web.
4. Actions > Desplegar Apps Script > Run workflow.

Después de un cambio en el dashboard o el estilo, ejecuta `configurar` en el Sheet
(menú Finanzas > Configurar o reparar la hoja).
