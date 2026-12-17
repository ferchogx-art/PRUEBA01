const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("posLocalAPI", {
  cargarEstado: () => ipcRenderer.invoke("pos:load-state"),
  guardarEstado: state => ipcRenderer.invoke("pos:save-state", state)
});
