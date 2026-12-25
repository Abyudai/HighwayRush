// Highway Rush — Electron desktop shell.
// Loads the bundled production build from dist/ with no network access,
// exposes a tiny display/quit bridge to the renderer and handles fullscreen.
const { app, BrowserWindow, ipcMain, screen } = require('electron');
const path = require('node:path');

const APP_ID = 'com.highwayrush.game';
let mainWindow = null;

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });
}

app.setAppUserModelId(APP_ID);

function primaryDisplayInfo() {
  const display = screen.getPrimaryDisplay();
  const width = Math.round(display.size.width * display.scaleFactor);
  const height = Math.round(display.size.height * display.scaleFactor);
  return {
    nativeResolution: `${width}x${height}`,
    workArea: display.workArea,
    bounds: display.bounds,
    scaleFactor: display.scaleFactor,
  };
}

function createWindow() {
  const display = screen.getPrimaryDisplay();
  const area = display.workAreaSize;
  const width = Math.min(1600, Math.max(1024, area.width - 60));
  const height = Math.min(900, Math.max(640, area.height - 60));

  mainWindow = new BrowserWindow({
    width,
    height,
    minWidth: 1024,
    minHeight: 640,
    center: true,
    show: false,
    backgroundColor: '#05070b',
    title: 'Highway Rush',
    icon: path.join(__dirname, '..', 'build', 'icon.ico'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: false,
    },
  });

  mainWindow.setMenuBarVisibility(false);
  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    mainWindow.focus();
  });

  // The game is fully self-contained: block popups and any navigation away
  // from the bundled index.html.
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('file://')) event.preventDefault();
  });

  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11') {
      mainWindow.setFullScreen(!mainWindow.isFullScreen());
      event.preventDefault();
    } else if (input.key === 'F12' && !app.isPackaged) {
      mainWindow.webContents.toggleDevTools();
      event.preventDefault();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
}

function targetWindow(event) {
  return BrowserWindow.fromWebContents(event.sender) || mainWindow;
}

function registerIpc() {
  ipcMain.on('display:native', (event) => {
    event.returnValue = primaryDisplayInfo();
  });

  ipcMain.handle('display:set', (event, options = {}) => {
    const win = targetWindow(event);
    if (!win) return { ok: false };
    const mode = ['windowed', 'borderless', 'fullscreen'].includes(options.mode) ? options.mode : 'windowed';
    const match = /^(\d{3,5})x(\d{3,5})$/.exec(String(options.resolution || ''));
    const wantW = match ? Number(match[1]) : 1600;
    const wantH = match ? Number(match[2]) : 900;
    const display = screen.getDisplayMatching(win.getBounds());

    if (mode === 'fullscreen') {
      win.setResizable(true);
      win.setFullScreen(true);
    } else if (mode === 'borderless') {
      win.setFullScreen(false);
      win.setResizable(true);
      // Cover the whole display (including the taskbar area) without a
      // mode switch, giving a borderless windowed look.
      win.setBounds(display.bounds);
      win.setResizable(false);
    } else {
      win.setFullScreen(false);
      win.setResizable(true);
      const width = Math.min(Math.max(1024, wantW), display.workAreaSize.width);
      const height = Math.min(Math.max(640, wantH), display.workAreaSize.height);
      win.setContentSize(width, height);
      win.center();
    }
    return { ok: true, mode, bounds: win.getBounds(), fullScreen: win.isFullScreen() };
  });

  ipcMain.handle('app:info', () => ({
    version: app.getVersion(),
    name: app.getName(),
    packaged: app.isPackaged,
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    ...primaryDisplayInfo(),
  }));

  ipcMain.on('app:quit', () => {
    app.quit();
  });
}

app.whenReady().then(() => {
  registerIpc();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
