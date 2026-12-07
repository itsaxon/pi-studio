import { contextBridge, ipcRenderer } from 'electron';
import type { CreateSessionInput, PiApi, SessionEvent } from '../shared/types';
import { CH } from '../shared/types';

const api: PiApi = {
  info: () => ipcRenderer.invoke(CH.info),
  pickFolder: () => ipcRenderer.invoke(CH.pickFolder),
  createSession: (input: CreateSessionInput) => ipcRenderer.invoke(CH.createSession, input),
  listSessions: () => ipcRenderer.invoke(CH.listSessions),
  closeSession: (id: string) => ipcRenderer.invoke(CH.closeSession, id),
  prompt: (id: string, text: string) => ipcRenderer.invoke(CH.prompt, id, text),
  steer: (id: string, text: string) => ipcRenderer.invoke(CH.steer, id, text),
  followUp: (id: string, text: string) => ipcRenderer.invoke(CH.followUp, id, text),
  abort: (id: string) => ipcRenderer.invoke(CH.abort, id),
  getTranscript: (id: string) => ipcRenderer.invoke(CH.transcript, id),
  listModels: (id: string) => ipcRenderer.invoke(CH.listModels, id),
  setModel: (id: string, model: string) => ipcRenderer.invoke(CH.setModel, id, model),
  setThinking: (id: string, level: string) => ipcRenderer.invoke(CH.setThinking, id, level),
  compact: (id: string) => ipcRenderer.invoke(CH.compact, id),
  onEvent: (listener: (e: SessionEvent) => void) => {
    const handler = (_event: unknown, payload: SessionEvent): void => listener(payload);
    ipcRenderer.on(CH.event, handler);
    return () => {
      ipcRenderer.removeListener(CH.event, handler);
    };
  },
};

contextBridge.exposeInMainWorld('pi', api);
