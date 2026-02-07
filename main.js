const { app, BrowserWindow, ipcMain } = require("electron");
const path = require("path");
const fs = require("fs");
const https = require("https");
const { spawn, execFile } = require("child_process");
const AdmZip = require("adm-zip");

// --- Config ---
const UPDATE_SERVER =
  process.env.UPDATE_SERVER || "https://spacegame-server.up.railway.app";
const INSTALL_DIR = path.join(
  process.env.LOCALAPPDATA || app.getPath("userData"),
  "SpaceGame"
);
const GAME_DIR = path.join(INSTALL_DIR, "game");
const VERSION_FILE = path.join(INSTALL_DIR, "version.json");

let mainWindow;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 800,
    height: 520,
    frame: false,
    resizable: false,
    backgroundColor: "#0a0e14",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  mainWindow.loadFile(path.join(__dirname, "renderer", "index.html"));
}

app.whenReady().then(createWindow);
app.on("window-all-closed", () => app.quit());

// --- Helpers ---

function ensureDirs() {
  fs.mkdirSync(INSTALL_DIR, { recursive: true });
  fs.mkdirSync(GAME_DIR, { recursive: true });
}

function getGameVersion() {
  try {
    return JSON.parse(fs.readFileSync(VERSION_FILE, "utf-8")).version || null;
  } catch {
    return null;
  }
}

function setGameVersion(version) {
  fs.writeFileSync(VERSION_FILE, JSON.stringify({ version }), "utf-8");
}

function getLauncherVersion() {
  return app.getVersion();
}

function httpsGetJSON(url) {
  return new Promise((resolve, reject) => {
    https
      .get(url, { headers: { "User-Agent": "SpaceGameLauncher/1.0" } }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          return httpsGetJSON(res.headers.location).then(resolve).catch(reject);
        }
        if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode}`));
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => resolve(JSON.parse(Buffer.concat(chunks).toString())));
        res.on("error", reject);
      })
      .on("error", reject);
  });
}

function downloadFile(url, destPath, progressCb) {
  return new Promise((resolve, reject) => {
    const doRequest = (requestUrl) => {
      https
        .get(requestUrl, { headers: { "User-Agent": "SpaceGameLauncher/1.0" } }, (res) => {
          if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
            return doRequest(res.headers.location);
          }
          if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode}`));

          const total = parseInt(res.headers["content-length"] || "0", 10);
          let received = 0;
          const file = fs.createWriteStream(destPath);

          res.on("data", (chunk) => {
            received += chunk.length;
            file.write(chunk);
            if (progressCb) progressCb(received, total);
          });
          res.on("end", () => {
            file.end(() => resolve());
          });
          res.on("error", (err) => {
            file.close();
            reject(err);
          });
        })
        .on("error", reject);
    };
    doRequest(url);
  });
}

function compareVersions(a, b) {
  if (!a || !b) return -1;
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) < (pb[i] || 0)) return -1;
    if ((pa[i] || 0) > (pb[i] || 0)) return 1;
  }
  return 0;
}

// --- IPC Handlers ---

// Check Railway server for all update info
ipcMain.handle("check-updates", async () => {
  ensureDirs();
  const launcherVersion = getLauncherVersion();
  const gameVersion = getGameVersion();
  const gameInstalled =
    gameVersion !== null && fs.existsSync(path.join(GAME_DIR, "SpaceGame.exe"));

  try {
    const updates = await httpsGetJSON(`${UPDATE_SERVER}/api/updates`);

    const launcherNeedsUpdate =
      updates.launcher &&
      compareVersions(launcherVersion, updates.launcher.version) < 0;

    const gameNeedsUpdate =
      updates.game &&
      (!gameInstalled || compareVersions(gameVersion, updates.game.version) < 0);

    return {
      launcherVersion,
      gameVersion,
      gameInstalled,
      remote: updates,
      launcherNeedsUpdate,
      gameNeedsUpdate,
    };
  } catch (err) {
    return {
      launcherVersion,
      gameVersion,
      gameInstalled,
      remote: null,
      error: err.message,
    };
  }
});

// Self-update the launcher: download new installer, run it silently, quit
ipcMain.handle("update-launcher", async (_event, downloadUrl) => {
  const tempDir = app.getPath("temp");
  const installerPath = path.join(tempDir, "SpaceGameLauncherSetup.exe");
  const batPath = path.join(tempDir, "spacegame_launcher_update.bat");
  const appExePath = app.getPath("exe");

  // Download the new installer with progress
  await downloadFile(downloadUrl, installerPath, (received, total) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("progress", {
        phase: "launcher",
        received,
        total,
      });
    }
  });

  // Write a batch script that:
  // 1. Waits for this process to exit
  // 2. Runs the NSIS installer silently
  // 3. Cleans up
  // NSIS oneClick + runAfterFinish will auto-relaunch the new launcher
  const bat = `@echo off
timeout /t 3 /nobreak >nul
"${installerPath}" /S
del "${batPath}"
`;

  fs.writeFileSync(batPath, bat);

  // Run the batch script detached
  const child = spawn("cmd.exe", ["/c", batPath], {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
  });
  child.unref();

  // Quit so the installer can overwrite our files
  app.quit();
  return { success: true };
});

// Download and install / update the game
ipcMain.handle("update-game", async (_event, downloadUrl, version) => {
  ensureDirs();
  const zipPath = path.join(INSTALL_DIR, "SpaceGame.zip");

  // Download with progress
  await downloadFile(downloadUrl, zipPath, (received, total) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("progress", {
        phase: "game",
        received,
        total,
      });
    }
  });

  // Extract
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("status", "Extraction en cours...");
  }

  // Clear old game files
  if (fs.existsSync(GAME_DIR)) {
    fs.rmSync(GAME_DIR, { recursive: true, force: true });
  }
  fs.mkdirSync(GAME_DIR, { recursive: true });

  const zip = new AdmZip(zipPath);
  zip.extractAllTo(GAME_DIR, true);

  // Cleanup
  fs.unlinkSync(zipPath);

  // Save version
  setGameVersion(version);

  return { success: true };
});

// Launch the game
ipcMain.handle("launch-game", async () => {
  const exePath = path.join(GAME_DIR, "SpaceGame.exe");
  if (!fs.existsSync(exePath)) {
    return { error: "SpaceGame.exe introuvable" };
  }

  const child = execFile(exePath, [], {
    cwd: GAME_DIR,
    detached: true,
    stdio: "ignore",
  });
  child.unref();
  return { success: true };
});

// Uninstall the game
ipcMain.handle("uninstall", async () => {
  if (fs.existsSync(GAME_DIR)) {
    fs.rmSync(GAME_DIR, { recursive: true, force: true });
  }
  if (fs.existsSync(VERSION_FILE)) {
    fs.unlinkSync(VERSION_FILE);
  }
  return { success: true };
});

// Window controls
ipcMain.on("window-minimize", () => mainWindow?.minimize());
ipcMain.on("window-close", () => mainWindow?.close());
