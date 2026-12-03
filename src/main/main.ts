import { app, BrowserWindow, shell } from 'electron';
import * as path from 'node:path';
import { attachWindowNavigationGuards, type WebContentsLike } from './navigation-guard';

const APP_HOSTS = ['preview.local'];

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1100,
    height: 800,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  attachWindowNavigationGuards(win.webContents as unknown as WebContentsLike, {
    openExternal: (url) => {
      void shell.openExternal(url);
    },
    appHosts: APP_HOSTS,
    previewFramePrefix: 'preview-sandbox-',
  });

  void win.loadFile(path.join(__dirname, '..', '..', 'src', 'renderer', 'index.html'));
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
