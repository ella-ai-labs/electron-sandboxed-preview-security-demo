import { contextBridge } from 'electron';

// Deliberately minimal: the demo needs no privileged IPC. External link
// opening goes through window.open -> setWindowOpenHandler -> shell.openExternal,
// so the renderer never gets a direct shell handle.
contextBridge.exposeInMainWorld('previewAppInfo', {
  platform: process.platform,
});
