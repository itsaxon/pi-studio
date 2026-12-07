import { contextBridge, ipcRenderer } from 'electron';
import { CH, PiApi, SessionEvent } from '../shared/types';

const api: Partial<PiApi> = {
  info: () => ipcRenderer.invoke(CH.info),
  pickFolder: () => ipcRenderer.invoke(CH.pickFolder),
  onEvent: (listener: (e: SessionEvent) => void) => {
    const handler = (_e: unknown, payload: SessionEvent) => listener(payload);
    ipcRenderer.on(CH.event, handler);
    return () => ipcRenderer.removeListener(CH.event, handler);
  },
};

contextBridge.exposeInMainWorld('pi', api);
