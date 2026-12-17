const { app, BrowserWindow, ipcMain, shell } = require("electron");
const fs = require("node:fs/promises");
const path = require("node:path");

const APP_NAME = "POS Comercial Express";
const STATE_FILE = "pos-state.json";
const BACKUP_LIMIT = 30;

app.setName(APP_NAME);
app.setPath("userData", path.join(app.getPath("appData"), APP_NAME));

const userDataPath = app.getPath("userData");
const statePath = path.join(userDataPath, STATE_FILE);
const backupsPath = path.join(userDataPath, "backups");
let saveQueue = Promise.resolve();

function assertState(state) {
  if (!state || typeof state !== "object" || Array.isArray(state)) {
    throw new TypeError("El estado del POS debe ser un objeto.");
  }
  return JSON.stringify(state);
}

async function archiveCurrentState() {
  let currentState;
  try {
    currentState = await fs.readFile(statePath, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }

  const date = new Date().toISOString().slice(0, 10);
  const backupPath = path.join(backupsPath, `pos-state-${date}.json`);
  try {
    await fs.access(backupPath);
    return;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }

  await fs.mkdir(backupsPath, { recursive: true });
  await fs.writeFile(backupPath, currentState, { encoding: "utf8", flag: "wx" });
  const backups = (await fs.readdir(backupsPath))
    .filter(name => /^pos-state-\d{4}-\d{2}-\d{2}\.json$/.test(name))
    .sort()
    .reverse();
  await Promise.all(backups.slice(BACKUP_LIMIT).map(name =>
    fs.unlink(path.join(backupsPath, name))
  ));
}

ipcMain.handle("pos:load-state", async () => {
  try {
    const contents = await fs.readFile(statePath, "utf8");
    const state = JSON.parse(contents);
    assertState(state);
    return state;
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw new Error(`No se pudo leer el archivo de datos del POS: ${error.message}`);
  }
});

ipcMain.handle("pos:save-state", async (_event, state) => {
  const contents = assertState(state);
  const saveOperation = saveQueue.then(async () => {
    await fs.mkdir(userDataPath, { recursive: true });
    await archiveCurrentState();
    const temporaryPath = `${statePath}.${process.pid}.${Date.now()}.tmp`;
    try {
      await fs.writeFile(temporaryPath, contents, "utf8");
      await fs.rename(temporaryPath, statePath);
    } catch (error) {
      await fs.rm(temporaryPath, { force: true });
      throw new Error(`No se pudo guardar el archivo de datos del POS: ${error.message}`);
    }
    return { ok: true };
  });
  saveQueue = saveOperation.catch(() => {});
  return saveOperation;
});

function createWindow() {
  const window = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 980,
    minHeight: 680,
    title: APP_NAME,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url === "about:blank") return { action: "allow" };
    if (/^https:\/\/(script\.google\.com|drive\.google\.com)\//i.test(url)) {
      shell.openExternal(url);
    }
    return { action: "deny" };
  });

  window.loadFile(path.join(__dirname, "posfer1112 (1).html"));
}

const hasSingleInstance = app.requestSingleInstanceLock();
if (!hasSingleInstance) {
  app.quit();
} else {
  app.on("second-instance", () => {
    const [window] = BrowserWindow.getAllWindows();
    if (window) {
      if (window.isMinimized()) window.restore();
      window.focus();
    }
  });

  app.whenReady().then(() => {
    createWindow();
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
