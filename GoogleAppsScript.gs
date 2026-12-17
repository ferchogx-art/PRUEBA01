const POS_SYNC_SHEETS = [
  { key: "ventas", name: "Ventas", headers: ["ticketId", "folio", "fechaDia", "fecha", "sucursalId", "sucursal", "estado", "cliente", "pago", "subtotal", "iva", "total", "montoAbonado", "saldoPendiente", "costoEnvio", "itemsJson"] },
  { key: "detalleVentas", name: "Detalle ventas", headers: ["ticketId", "folio", "fechaDia", "sucursalId", "cliente", "renglon"] },
  { key: "cotizaciones", name: "Cotizaciones", headers: ["folio", "fecha", "cliente", "total", "vigencia"] },
  { key: "devoluciones", name: "Devoluciones y cancelaciones", headers: ["folio", "ticketId", "fecha", "fechaDia", "cliente", "tipo", "motivo", "total"] },
  { key: "cierres", name: "Cierres diarios", headers: ["cierreId", "fechaDia", "sucursalId", "sucursal", "fechaHora", "totalVentas", "esperado", "contado", "diff", "depositos"] },
  { key: "egresos", name: "Egresos", headers: ["id", "fechaDia", "sucursalId", "categoria", "descripcion", "monto", "metodo"] },
  { key: "compras", name: "Compras", headers: ["id", "fecha", "sucursalId", "proveedorId", "total"] },
  { key: "ajustesInventario", name: "Ajustes inventario", headers: ["id", "fecha", "fechaDia", "sucursalId", "productoId", "tipo", "cantidad", "motivo"] },
  { key: "inventarios", name: "Productos e inventario", headers: ["id", "sku", "nombre", "costo", "precio", "stock", "stockMin", "proveedorId"] },
  { key: "proveedores", name: "Proveedores", headers: ["id", "nombre", "contacto", "tel", "credito"] },
  { key: "envios", name: "Envios", headers: ["ticketId", "folio", "sucursalId", "sucursal", "cliente", "direccion", "estado", "fotoUrl", "fotoFecha"] },
  { key: "clientes", name: "Clientes", headers: ["id", "nombre", "tel", "dir"] },
  { key: "sucursales", name: "Sucursales", headers: ["id", "nombre", "activa"] },
  { key: "vendedores", name: "Vendedores", headers: ["id", "numero", "nombre", "activo"] },
  { key: "conteosPorSucursal", name: "Conteo de efectivo", headers: ["sucursalId", "denominacion", "cantidad"], mode: "cash-counts" },
  { key: "arqueosPorSucursal", name: "Configuracion de arqueo", headers: ["sucursalId", "fondo", "depositos", "refDeposito"], mode: "object-map" }
];

function doGet() {
  return posJsonResponse_({ ok: true, message: "POS Google Sheets endpoint listo." });
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) {
    return posJsonResponse_({ ok: false, error: "Hay otra sincronizacion en curso. Intenta de nuevo." });
  }

  try {
    const body = e && e.postData && e.postData.contents;
    if (!body) throw new Error("La solicitud no contiene datos.");

    const payload = JSON.parse(body);
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new Error("El contenido recibido no es un objeto POS valido.");
    }

    if (payload.accion === "subir_archivo") {
      return posUploadFile_(payload);
    }
    if (payload.accion === "backup_crear") {
      posRequireBackupKey_(payload.backupKey);
      return posCreateBackup_(payload);
    }
    if (payload.accion === "backup_listar") {
      posRequireBackupKey_(payload.backupKey);
      return posListBackups_();
    }
    if (payload.accion === "backup_restaurar") {
      posRequireBackupKey_(payload.backupKey);
      return posRestoreBackup_(payload.respaldoId);
    }

    const spreadsheet = posGetSpreadsheet_();
    const resultado = {};
    POS_SYNC_SHEETS.forEach(config => {
      if (!Object.prototype.hasOwnProperty.call(payload, config.key)) return;
      const registros = posGetRecords_(payload[config.key], config);
      resultado[config.name] = posWriteSnapshot_(spreadsheet, config, registros);
    });

    const control = {
      actualizadoEn: payload.actualizadoEn || new Date().toISOString(),
      empresa: payload.empresa || "Mi Negocio",
      pestanas: resultado
    };
    posWriteSnapshot_(spreadsheet, {
      name: "Control sincronizacion",
      headers: ["actualizadoEn", "empresa", "pestanas"]
    }, [control]);

    return posJsonResponse_({ ok: true, ...control });
  } catch (error) {
    console.error("Error sincronizando POS: " + error.message);
    return posJsonResponse_({ ok: false, error: error.message || String(error) });
  } finally {
    lock.releaseLock();
  }
}

function posUploadFile_(payload) {
  const carpetasPermitidas = ["logos", "entregas"];
  const carpeta = String(payload.carpeta || "");
  const base64 = String(payload.base64 || "");
  if (!carpetasPermitidas.includes(carpeta)) {
    throw new Error("La carpeta solicitada no esta permitida.");
  }
  if (!base64) throw new Error("No se recibio el archivo.");

  const mimeType = String(payload.mimeType || "application/octet-stream");
  const nombreOriginal = String(payload.nombre || "archivo");
  const referencia = String(payload.referencia || "").trim();
  const nombreSeguro = (referencia ? referencia + "_" : "")
    + nombreOriginal.replace(/[\\/:*?"<>|#%]/g, "_").slice(0, 150);
  const bytes = Utilities.base64Decode(base64);
  const blob = Utilities.newBlob(bytes, mimeType, nombreSeguro);
  const folder = posGetDriveFolder_(carpeta);
  const file = folder.createFile(blob);
  return posJsonResponse_({ ok: true, url: file.getUrl(), fileId: file.getId() });
}

function posRequireBackupKey_(providedKey) {
  const expectedKey = PropertiesService.getScriptProperties().getProperty("POS_BACKUP_KEY");
  if (!expectedKey) {
    throw new Error("Configura POS_BACKUP_KEY en las propiedades del proyecto de Apps Script.");
  }
  if (typeof providedKey !== "string" || providedKey !== expectedKey) {
    throw new Error("Clave de respaldo incorrecta.");
  }
}

function posCreateBackup_(payload) {
  const estado = payload.estado;
  if (!estado || typeof estado !== "object" || Array.isArray(estado)
    || !Array.isArray(estado.productos) || !Array.isArray(estado.ventas)) {
    throw new Error("El respaldo no contiene un estado válido del POS.");
  }

  const now = new Date();
  const fecha = Utilities.formatDate(now, Session.getScriptTimeZone(), "yyyyMMdd_HHmmss");
  const nombre = "POS_respaldo_" + fecha + "_" + now.getTime() + ".json";
  const contenido = JSON.stringify({
    formato: "pos-backup-v1",
    creadoEn: now.toISOString(),
    empresa: String(payload.empresa || "Mi Negocio"),
    estado
  });
  const tamanoBytes = Utilities.newBlob(contenido, "application/json").getBytes().length;
  if (tamanoBytes > 25000000) {
    throw new Error("El respaldo supera el límite de 25 MB. Quita archivos Base64 locales o contacta al administrador.");
  }

  const folder = posGetDriveFolder_("respaldos");
  folder.createFile(Utilities.newBlob(contenido, "application/json", nombre));
  return posJsonResponse_({ ok: true, nombre, creadoEn: now.toISOString(), tamanoBytes });
}

function posListBackups_() {
  const folder = posGetDriveFolder_("respaldos");
  const files = folder.getFiles();
  const respaldos = [];
  while (files.hasNext()) {
    const file = files.next();
    if (!/^POS_respaldo_.*\.json$/i.test(file.getName())) continue;
    respaldos.push({
      id: file.getId(),
      nombre: file.getName(),
      creadoEn: file.getDateCreated().toISOString(),
      tamanoBytes: file.getSize()
    });
  }
  respaldos.sort((a, b) => b.creadoEn.localeCompare(a.creadoEn));
  return posJsonResponse_({ ok: true, respaldos: respaldos.slice(0, 100) });
}

function posRestoreBackup_(fileId) {
  if (typeof fileId !== "string" || !fileId.trim()) {
    throw new Error("Selecciona un respaldo válido.");
  }
  const folder = posGetDriveFolder_("respaldos");
  const files = folder.getFiles();
  let selected = null;
  while (files.hasNext()) {
    const candidate = files.next();
    if (candidate.getId() === fileId && /^POS_respaldo_.*\.json$/i.test(candidate.getName())) {
      selected = candidate;
      break;
    }
  }
  if (!selected) throw new Error("No se encontró el respaldo en la carpeta de respaldos del POS.");
  if (selected.getSize() > 25000000) throw new Error("El respaldo seleccionado supera el límite de 25 MB.");

  const backup = JSON.parse(selected.getBlob().getDataAsString("UTF-8"));
  if (!backup || backup.formato !== "pos-backup-v1" || !backup.estado
    || !Array.isArray(backup.estado.productos) || !Array.isArray(backup.estado.ventas)) {
    throw new Error("El archivo seleccionado no es un respaldo válido del POS.");
  }
  return posJsonResponse_({
    ok: true,
    nombre: selected.getName(),
    creadoEn: backup.creadoEn || selected.getDateCreated().toISOString(),
    estado: backup.estado
  });
}

function posGetDriveFolder_(category) {
  const properties = PropertiesService.getScriptProperties();
  const rootId = properties.getProperty("POS_DRIVE_ROOT_FOLDER_ID");
  let root = rootId ? DriveApp.getFolderById(rootId) : null;
  if (!root) {
    root = DriveApp.createFolder("POS - Archivos");
    properties.setProperty("POS_DRIVE_ROOT_FOLDER_ID", root.getId());
  }

  const matches = root.getFoldersByName(category);
  return matches.hasNext() ? matches.next() : root.createFolder(category);
}

function posGetSpreadsheet_() {
  const spreadsheetId = PropertiesService.getScriptProperties().getProperty("POS_SPREADSHEET_ID");
  const spreadsheet = spreadsheetId
    ? SpreadsheetApp.openById(spreadsheetId)
    : SpreadsheetApp.getActiveSpreadsheet();
  if (!spreadsheet) {
    throw new Error("Vincula el proyecto a una hoja o configura POS_SPREADSHEET_ID en las propiedades del script.");
  }
  return spreadsheet;
}

function posGetRecords_(value, config) {
  if (config.mode === "cash-counts") {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new Error("El campo " + config.key + " debe ser un objeto.");
    }
    return Object.keys(value).sort().reduce((rows, sucursalId) => {
      const denominaciones = value[sucursalId];
      if (!denominaciones || typeof denominaciones !== "object" || Array.isArray(denominaciones)) return rows;
      Object.keys(denominaciones).forEach(denominacion => {
        rows.push({ sucursalId, denominacion, cantidad: denominaciones[denominacion] });
      });
      return rows;
    }, []);
  }

  if (config.mode === "object-map") {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new Error("El campo " + config.key + " debe ser un objeto.");
    }
    return Object.keys(value).sort().map(sucursalId => {
      const datos = value[sucursalId];
      const registro = datos && typeof datos === "object" && !Array.isArray(datos)
        ? datos
        : { valor: datos };
      return { ...registro, sucursalId };
    });
  }

  if (!Array.isArray(value)) {
    throw new Error("El campo " + config.key + " debe ser una lista.");
  }
  return value.map(registro => {
    if (registro && typeof registro === "object" && !Array.isArray(registro)) return registro;
    return { valor: registro };
  });
}

function posWriteSnapshot_(spreadsheet, config, records) {
  const sheet = spreadsheet.getSheetByName(config.name) || spreadsheet.insertSheet(config.name);
  const lastColumn = sheet.getLastColumn();
  const priorHeaders = lastColumn
    ? sheet.getRange(1, 1, 1, lastColumn).getValues()[0].filter(value => value !== "")
    : [];
  const extraHeaders = [];
  records.forEach(record => {
    Object.keys(record).forEach(key => {
      if (!config.headers.includes(key) && !priorHeaders.includes(key) && !extraHeaders.includes(key)) {
        extraHeaders.push(key);
      }
    });
  });
  const headers = Array.from(new Set(config.headers.concat(priorHeaders, extraHeaders)));

  // These tabs are full snapshots from the POS; do not enter manual data in them.
  sheet.clearContents();
  sheet.getRange(1, 1, 1, headers.length).setValues([headers.map(posCellValue_)]);
  if (records.length) {
    const values = records.map(record => headers.map(header => posCellValue_(record[header])));
    sheet.getRange(2, 1, values.length, headers.length).setValues(values);
  }
  sheet.setFrozenRows(1);
  return records.length;
}

function posCellValue_(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") return JSON.stringify(value);
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(value)) return "'" + value;
  return value;
}

function posJsonResponse_(value) {
  return ContentService
    .createTextOutput(JSON.stringify(value))
    .setMimeType(ContentService.MimeType.JSON);
}
