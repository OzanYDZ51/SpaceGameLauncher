const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("launcher", {
  // Check Railway server for all updates (launcher + game)
  checkUpdates: () => ipcRenderer.invoke("check-updates"),

  // Self-update the launcher (downloads installer, quits, installs, restarts)
  updateLauncher: (downloadUrl) =>
    ipcRenderer.invoke("update-launcher", downloadUrl),

  // Download and install / update the game
  updateGame: (downloadUrl, version) =>
    ipcRenderer.invoke("update-game", downloadUrl, version),

  // Launch SpaceGame.exe
  launchGame: () => ipcRenderer.invoke("launch-game"),

  // Uninstall game files
  uninstall: () => ipcRenderer.invoke("uninstall"),

  // Events from main process
  onProgress: (cb) =>
    ipcRenderer.on("progress", (_, data) => cb(data)),
  onStatus: (cb) =>
    ipcRenderer.on("status", (_, msg) => cb(msg)),

  // Window controls
  windowMinimize: () => ipcRenderer.send("window-minimize"),
  windowClose: () => ipcRenderer.send("window-close"),
});
