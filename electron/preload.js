'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const inv = (ch) => (...a) => ipcRenderer.invoke(ch, ...a);
contextBridge.exposeInMainWorld('desk', {
  load: inv('desk:load'),
  save: inv('desk:save'),
  backupNow: inv('desk:backupNow'),
  info: inv('desk:info'),
  deviceId: inv('desk:deviceId'),
  snapshot: inv('desk:snapshot'),
  chooseDrive: inv('desk:chooseDrive'),
  list: inv('desk:list'),
  restore: inv('desk:restore'),
  seen: inv('desk:seen'),
  handoff: inv('desk:handoff'),
  switchSlot: inv('desk:switchSlot'),
  openFolder: inv('desk:openFolder'),
  quit: inv('desk:quit'),
  onFlush: (cb) => ipcRenderer.on('desk:flush', () => cb()),
  flushDone: () => ipcRenderer.send('desk:flushDone')
});
