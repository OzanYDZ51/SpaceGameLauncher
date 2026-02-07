// DOM elements
const statusText = document.getElementById("status-text");
const launcherVersion = document.getElementById("launcher-version");
const gameVersion = document.getElementById("game-version");
const progressContainer = document.getElementById("progress-container");
const progressLabel = document.getElementById("progress-label");
const progressFill = document.getElementById("progress-fill");
const progressText = document.getElementById("progress-text");
const btnPlay = document.getElementById("btn-play");
const btnUninstall = document.getElementById("btn-uninstall");

// --- Helpers ---

function formatBytes(bytes) {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1048576) return (bytes / 1024).toFixed(1) + " KB";
  return (bytes / 1048576).toFixed(1) + " MB";
}

function setStatus(text) {
  statusText.textContent = text;
}

function showProgress(label) {
  progressLabel.textContent = label;
  progressContainer.style.display = "block";
  progressFill.style.width = "0%";
  progressText.textContent = "0%";
}

function hideProgress() {
  progressContainer.style.display = "none";
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

// --- Progress listener ---

window.launcher.onProgress(({ phase, received, total }) => {
  if (total > 0) {
    const pct = Math.round((received / total) * 100);
    progressFill.style.width = pct + "%";
    progressText.textContent = `${formatBytes(received)} / ${formatBytes(total)}  (${pct}%)`;
  } else {
    progressText.textContent = formatBytes(received);
  }
});

window.launcher.onStatus((msg) => setStatus(msg));

// --- Main auto-update flow ---
// Fully automatic: check → update launcher if needed → update game if needed → JOUER

async function init() {
  setStatus("Connexion au serveur...");

  // Step 1: Check Railway server for updates
  const info = await window.launcher.checkUpdates();

  launcherVersion.textContent = "v" + info.launcherVersion;
  gameVersion.textContent = info.gameVersion
    ? "v" + info.gameVersion
    : "Non installe";

  // Offline / error
  if (info.error) {
    setStatus("Serveur injoignable");
    if (info.gameInstalled) {
      // Can still play offline
      btnPlay.disabled = false;
      btnUninstall.style.display = "block";
      setStatus("Mode hors-ligne");
    }
    return;
  }

  // Show remote versions
  if (info.remote.launcher) {
    launcherVersion.textContent =
      "v" + info.launcherVersion +
      (info.launcherNeedsUpdate
        ? " → v" + info.remote.launcher.version
        : "");
    if (info.launcherNeedsUpdate) {
      launcherVersion.classList.add("warning");
    } else {
      launcherVersion.classList.add("ok");
    }
  }

  if (info.remote.game) {
    gameVersion.textContent = info.gameVersion
      ? "v" + info.gameVersion +
        (info.gameNeedsUpdate ? " → v" + info.remote.game.version : "")
      : "Non installe → v" + info.remote.game.version;
    if (info.gameNeedsUpdate) {
      gameVersion.classList.add("warning");
    } else if (info.gameInstalled) {
      gameVersion.classList.add("ok");
    }
  }

  // Step 2: Auto-update launcher if needed
  if (info.launcherNeedsUpdate && info.remote.launcher.download_url) {
    setStatus("Mise a jour du launcher...");
    showProgress("MISE A JOUR DU LAUNCHER");

    // This will download, spawn installer, and quit the app
    // The new launcher will relaunch automatically
    await window.launcher.updateLauncher(info.remote.launcher.download_url);

    // If we reach here, something went wrong (app should have quit)
    setStatus("Redemarrage...");
    return;
  }

  // Step 3: Auto-update game if needed
  if (info.gameNeedsUpdate && info.remote.game.download_url) {
    setStatus("Mise a jour du jeu...");
    showProgress("MISE A JOUR DU JEU");

    try {
      await window.launcher.updateGame(
        info.remote.game.download_url,
        info.remote.game.version
      );

      gameVersion.textContent = "v" + info.remote.game.version;
      gameVersion.classList.remove("warning");
      gameVersion.classList.add("ok");
      hideProgress();
    } catch (err) {
      setStatus("Erreur: " + err.message);
      hideProgress();
      return;
    }
  }

  // Step 4: Ready to play
  setStatus("Pret");
  btnPlay.disabled = false;
  btnUninstall.style.display = "block";
}

// --- Launch game ---

btnPlay.addEventListener("click", async () => {
  btnPlay.disabled = true;
  setStatus("Lancement...");

  const result = await window.launcher.launchGame();
  if (result.error) {
    setStatus("Erreur: " + result.error);
    btnPlay.disabled = false;
    return;
  }

  setStatus("Jeu en cours");
  // Close launcher after a short delay
  await sleep(1500);
  window.launcher.windowClose();
});

// --- Uninstall ---

btnUninstall.addEventListener("click", async () => {
  const result = await window.launcher.uninstall();
  if (result.success) {
    gameVersion.textContent = "Non installe";
    gameVersion.classList.remove("ok");
    btnPlay.disabled = true;
    btnUninstall.style.display = "none";
    setStatus("Desinstalle - relancez le launcher pour reinstaller");
  }
});

// --- Window controls ---

document.getElementById("btn-minimize").addEventListener("click", () => {
  window.launcher.windowMinimize();
});
document.getElementById("btn-close").addEventListener("click", () => {
  window.launcher.windowClose();
});

// --- Start ---
init();
