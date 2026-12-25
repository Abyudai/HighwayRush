// Minimal, context-isolated bridge between the game UI and the Electron shell.
const { contextBridge, ipcRenderer } = require('electron');

let native = null;
try {
  native = ipcRenderer.sendSync('display:native');
} catch {
  native = null;
}

contextBridge.exposeInMainWorld('highwayRushDesktop', {
  isDesktop: true,
  nativeResolution: native?.nativeResolution || null,
  setDisplay: (options) => ipcRenderer.invoke('display:set', options),
  info: () => ipcRenderer.invoke('app:info'),
  quit: () => ipcRenderer.send('app:quit'),
});
