# POS Comercial Express para Windows

## Crear el instalador

1. Instala Node.js 22 en Windows.
2. Desde esta carpeta, ejecuta `npm ci`.
3. Ejecuta `npm run dist:win`.
4. El instalador x64 se genera en `dist/POS Comercial Express Setup 1.0.0.exe`.

También se puede compilar en GitHub: ejecuta **Actions → Build Windows installer → Run workflow** y descarga el artefacto `POS-Comercial-Express-Setup`. El artefacto se conserva durante 14 días.

El instalador crea accesos directos en el escritorio y el menú Inicio. La sincronización con Google Sheets y los respaldos de Google Drive siguen usando la URL de Apps Script configurada dentro del POS; requieren conexión a Internet.

## Datos locales y migración

La aplicación de escritorio guarda el estado en `pos-state.json` bajo la carpeta de datos de usuario de Electron y conserva hasta 30 copias diarias anteriores en `backups/`. En Windows la ubicación es `%APPDATA%\POS Comercial Express`.

Para llevar el POS a otra computadora, instala la aplicación y usa **Marca y Metas → Actualizar lista → Restaurar seleccionado** para recuperar un respaldo de Google Drive. Los respaldos de Drive son independientes de las copias locales.

## Desarrollo

- `npm start`: abre la aplicación de escritorio local.
- `npm run dist:win`: crea el instalador NSIS x64.
