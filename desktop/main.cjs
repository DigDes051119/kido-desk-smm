const { app, BrowserWindow, Notification, Tray, Menu, nativeImage, dialog, ipcMain } = require("electron");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

let autoUpdater = null;
try {
  ({ autoUpdater } = require("electron-updater"));
} catch {
  // Optional in dev environments without bundled updater
}

const PORT = Number(process.env.SMM_PORT || 4789);
let mainWindow = null;
let tray = null;
let serverHandle = null;
let isQuitting = false;
let updateTimer = null;
let lastUpdaterStatus = null;

function sendUpdaterStatus(payload) {
  lastUpdaterStatus = payload;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("updater:status", payload);
  }
}

function setupAutoUpdater() {
  if (!autoUpdater || !app.isPackaged) return;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on("update-available", (info) => {
    sendUpdaterStatus({
      state: "downloading",
      version: info?.version || "",
      percent: 0,
    });
  });

  autoUpdater.on("update-not-available", () => {
    sendUpdaterStatus({ state: "up-to-date" });
  });

  autoUpdater.on("download-progress", (progress) => {
    sendUpdaterStatus({
      state: "downloading",
      percent: Math.round(progress?.percent || 0),
    });
  });

  autoUpdater.on("update-downloaded", (info) => {
    sendUpdaterStatus({
      state: "downloaded",
      version: info?.version || "",
      percent: 100,
    });
    showNativeNotification(
      {
        title: "Доступно обновление Kido Desk SMM Studio",
        body: `Версия ${info?.version || ""} скачана. Нажмите, чтобы установить и перезапустить.`,
        priority: "high",
      },
      () => {
        isQuitting = true;
        autoUpdater.quitAndInstall(true, true);
      }
    );
  });

  autoUpdater.on("error", (err) => {
    sendUpdaterStatus({
      state: "error",
      message: err && err.message ? err.message : String(err),
    });
  });

  setTimeout(() => {
    autoUpdater.checkForUpdates().catch(() => {});
  }, 3000);

  updateTimer = setInterval(() => {
    autoUpdater.checkForUpdates().catch(() => {});
  }, 15 * 60 * 1000);
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  function showNativeNotification(notif, onClick) {
    if (!Notification.isSupported()) return;
    const n = new Notification({
      title: notif.title || "Kido Desk SMM Studio",
      body: notif.body || "",
      icon: path.join(__dirname, "icon.png"),
      urgency: notif.priority === "high" ? "critical" : "normal",
    });
    n.on("click", () => {
      if (typeof onClick === "function") {
        onClick();
        return;
      }
      if (mainWindow) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.show();
        mainWindow.focus();
      }
    });
    n.show();
  }

  function createWindow() {
    mainWindow = new BrowserWindow({
      width: 1280,
      height: 820,
      minWidth: 400,
      minHeight: 680,
      title: "Kido Desk · Панель управления",
      icon: path.join(__dirname, "icon.ico"),
      backgroundColor: "#E9F0FB",
      frame: false,
      autoHideMenuBar: true,
      show: false,
      webPreferences: {
        preload: path.join(__dirname, "preload.cjs"),
        contextIsolation: true,
        nodeIntegration: false,
      },
    });

    mainWindow.once("ready-to-show", () => {
      if (mainWindow) {
        mainWindow.show();
        mainWindow.focus();
      }
    });

    mainWindow.webContents.on("did-finish-load", () => {
      if (
        lastUpdaterStatus &&
        (lastUpdaterStatus.state === "downloading" || lastUpdaterStatus.state === "downloaded")
      ) {
        sendUpdaterStatus(lastUpdaterStatus);
      }
    });

    mainWindow.loadURL(`http://127.0.0.1:${PORT}`);

    mainWindow.on("close", (event) => {
      if (!isQuitting && tray) {
        event.preventDefault();
        mainWindow.hide();
      }
    });
  }

  function createTray() {
    const icon = nativeImage.createFromPath(path.join(__dirname, "tray-icon.png"));
    tray = new Tray(icon);
    tray.setToolTip("Kido Desk · Панель управления");
    const contextMenu = Menu.buildFromTemplate([
      {
        label: "Открыть Kido Desk",
        click: () => {
          if (mainWindow) {
            mainWindow.show();
            mainWindow.focus();
          }
        },
      },
      {
        label: "Тестовое уведомление",
        click: () =>
          showNativeNotification({
            title: "Kido Desk SMM Studio",
            body: "Фоновый мониторинг напоминаний и 2FA активен.",
          }),
      },
      { type: "separator" },
      {
        label: "Выход",
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
    ]);
    tray.setContextMenu(contextMenu);
    tray.on("double-click", () => {
      if (mainWindow) {
        mainWindow.show();
        mainWindow.focus();
      }
    });
  }

  app.setAppUserModelId("kg.kidodesk.smmstudio");

  ipcMain.on("window:minimize", () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.minimize();
  });

  ipcMain.on("window:toggle-maximize", () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
  });

  ipcMain.on("window:close", () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close();
  });

  ipcMain.on("updater:check", () => {
    if (lastUpdaterStatus && lastUpdaterStatus.state === "downloaded") {
      sendUpdaterStatus(lastUpdaterStatus);
      return;
    }
    if (app.isPackaged && autoUpdater) {
      sendUpdaterStatus({ state: "checking" });
      autoUpdater.checkForUpdates().catch((err) => {
        sendUpdaterStatus({
          state: "error",
          message: err && err.message ? err.message : String(err),
        });
      });
    }
  });

  ipcMain.on("updater:install", () => {
    if (autoUpdater) {
      isQuitting = true;
      autoUpdater.quitAndInstall(true, true);
    }
  });

  app.whenReady().then(async () => {
    try {
      const dataDir = path.join(app.getPath("userData"), "data");
      const serverUrl = pathToFileURL(path.join(__dirname, "..", "server", "index.mjs")).href;
      const { startServer } = await import(serverUrl);

      serverHandle = await startServer({
        port: PORT,
        dataDir,
        onNotify: showNativeNotification,
      });

      createTray();
      createWindow();
      setupAutoUpdater();

      app.on("activate", () => {
        if (BrowserWindow.getAllWindows().length === 0) createWindow();
      });
    } catch (err) {
      dialog.showErrorBox(
        "Kido Desk SMM Studio",
        `Не удалось запустить приложение:\n${err && err.message ? err.message : String(err)}`
      );
      isQuitting = true;
      app.quit();
    }
  });

  app.on("before-quit", () => {
    isQuitting = true;
    if (updateTimer) {
      clearInterval(updateTimer);
      updateTimer = null;
    }
    if (serverHandle) {
      serverHandle.stop();
    }
  });
}
