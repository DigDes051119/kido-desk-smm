const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("kidoDesktop", {
  isDesktop: true,
  platform: process.platform,
  minimize: () => ipcRenderer.send("window:minimize"),
  toggleMaximize: () => ipcRenderer.send("window:toggle-maximize"),
  close: () => ipcRenderer.send("window:close"),
  checkForUpdates: () => ipcRenderer.send("updater:check"),
  installUpdate: () => ipcRenderer.send("updater:install"),
  onUpdateStatus: (cb) => {
    const handler = (_e, data) => cb(data);
    ipcRenderer.on("updater:status", handler);
    return () => ipcRenderer.removeListener("updater:status", handler);
  },
});
