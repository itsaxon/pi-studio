import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  CreateSessionInput,
  PiEvent,
  PiModelInfo,
  SessionEvent,
  SessionMeta,
  SessionStatus,
  ToolCall,
  TranscriptItem,
  TranscriptRole,
} from '../shared/types';
import { PiRpc } from './pi-rpc';

type MessageItem = Extract<TranscriptItem, { kind: 'message' }>;
type ToolItem = Extract<TranscriptItem, { kind: 'tool' }>;
type NoticeItem = Extract<TranscriptItem, { kind: 'notice' }>;

type AssistantCursor = {
  seq: number;
  text: string;
  blocks: Map<number, string>;
};

type RawState = {
  model?: string;
  provider?: string;
  thinking?: string;
  sessionName?: string;
  isStreaming?: boolean;
};

type ModelTarget = {
  provider: string;
  modelId: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => typeof entry === 'string' && entry.length > 0);
}

function textFromContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';

  const parts: string[] = [];
  for (const block of content) {
    if (typeof block === 'string') {
      parts.push(block);
      continue;
    }
    if (!isRecord(block)) continue;
    if (block.type === 'text' && typeof block.text === 'string') {
      parts.push(block.text);
    } else if (block.type === 'image') {
      parts.push('[image]');
    }
  }
  return parts.join('');
}

function printable(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value === undefined) return '';
  try {
    const serialized = JSON.stringify(value, null, 2);
    return serialized ?? String(value);
  } catch {
    return String(value);
  }
}

function toolOutput(value: unknown): string {
  if (value === undefined) return '';
  if (typeof value === 'string') return value;
  if (!isRecord(value)) return printable(value);

  const contentText = textFromContent(value.content);
  if (contentText) return contentText;
  if (typeof value.text === 'string') return value.text;
  if (value.details !== undefined) return printable(value.details);
  return printable(value);
}

function modelIdFromState(model: Record<string, unknown>): string | undefined {
  return stringValue(model.id) ?? stringValue(model.modelId);
}

function parseState(value: unknown): RawState {
  if (!isRecord(value)) return {};
  const model = isRecord(value.model) ? value.model : undefined;
  return {
    model: model ? modelIdFromState(model) : undefined,
    provider: model ? stringValue(model.provider) : undefined,
    thinking: stringValue(value.thinkingLevel),
    sessionName: stringValue(value.sessionName),
    isStreaming: typeof value.isStreaming === 'boolean' ? value.isStreaming : undefined,
  };
}

function modelThinkingLevels(model: Record<string, unknown>): string[] | undefined {
  const direct = stringList(model.thinkingLevels);
  if (direct.length > 0) return direct;

  if (isRecord(model.thinkingLevelMap)) {
    const levels = Object.entries(model.thinkingLevelMap)
      .filter(([, mapped]) => mapped !== null && mapped !== undefined && mapped !== false)
      .map(([level]) => level);
    if (levels.length > 0) return levels;
  }

  return undefined;
}

function mapModelInfo(value: unknown): PiModelInfo | undefined {
  if (!isRecord(value)) return undefined;
  const id = modelIdFromState(value);
  const provider = stringValue(value.provider);
  if (!id || !provider) return undefined;
  const name = stringValue(value.name) ?? id;
  const thinkingLevels = modelThinkingLevels(value);
  return {
    provider,
    id,
    name,
    ...(thinkingLevels ? { thinkingLevels } : {}),
  };
}

function defaultSessionName(cwd: string): string {
  return path.basename(cwd) || cwd;
}

function cloneItem(item: TranscriptItem): TranscriptItem {
  return structuredClone(item);
}

class Session {
  readonly id: string;
  readonly cwd: string;
  readonly createdAt: number;

  private readonly rpc: PiRpc;
  private readonly emitEvent: (event: SessionEvent) => void;
  private readonly transcript: TranscriptItem[] = [];
  private readonly itemsBySeq = new Map<number, TranscriptItem>();
  private readonly toolSeqById = new Map<string, number>();
  private readonly nameWasProvided: boolean;
  private readonly meta: SessionMeta;

  private sequence = 0;
  private activeAssistant: AssistantCursor | undefined;
  private activeUserSeq: number | undefined;
  private currentProvider: string | undefined;
  private modelCache: PiModelInfo[] | undefined;
  private agentActive = false;
  private compacting = false;
  private queuedSteering: string[] = [];
  private queuedFollowUps: string[] = [];
  private lastMetaSignature = '';
  private closed = false;
  private closePromise: Promise<void> | undefined;

  constructor(input: CreateSessionInput, cwd: string, emitEvent: (event: SessionEvent) => void) {
    this.id = randomUUID();
    this.cwd = cwd;
    this.createdAt = Date.now();
    this.emitEvent = emitEvent;
    this.nameWasProvided = Boolean(input.name?.trim());
    this.meta = {
      id: this.id,
      cwd,
      name: input.name?.trim() || defaultSessionName(cwd),
      createdAt: this.createdAt,
      status: 'idle',
    };

    this.rpc = new PiRpc({
      cwd,
      model: input.model,
      thinking: input.thinking,
      onEvent: (event) => this.handleEvent(event),
      onExit: (error) => this.markProcessFailed(error),
    });
  }

  async start(): Promise<void> {
    await this.rpc.start();
    const state = parseState(await this.rpc.send({ type: 'get_state' }, 20_000));
    this.applyState(state);
    this.agentActive = state.isStreaming === true;
    if (this.agentActive) this.refreshStatus();
    if (!this.nameWasProvided && state.sessionName) {
      this.meta.name = state.sessionName;
    }
    this.emitMeta();
  }

  snapshot(): SessionMeta {
    return { ...this.meta };
  }

  getTranscript(): TranscriptItem[] {
    return this.transcript.map(cloneItem);
  }

  private ensureOpen(): void {
    if (this.closed || this.meta.status === 'closed') {
      throw new Error('Session is closed');
    }
    if (this.meta.status === 'error') {
      throw new Error(this.meta.error ?? 'Session is in an error state');
    }
  }

  async prompt(text: string): Promise<void> {
    this.ensureOpen();
    await this.rpc.send({ type: 'prompt', message: text }, 60_000);
  }

  async steer(text: string): Promise<void> {
    this.ensureOpen();
    await this.rpc.send({ type: 'steer', message: text }, 30_000);
  }

  async followUp(text: string): Promise<void> {
    this.ensureOpen();
    await this.rpc.send({ type: 'follow_up', message: text }, 30_000);
  }

  async abort(): Promise<void> {
    this.ensureOpen();
    await this.rpc.send({ type: 'abort' }, 180_000);
  }

  async listModels(): Promise<PiModelInfo[]> {
    this.ensureOpen();
    const data = await this.rpc.send({ type: 'get_available_models' }, 30_000);
    if (!isRecord(data) || !Array.isArray(data.models)) {
      throw new Error('pi returned an invalid get_available_models response');
    }

    const models = data.models
      .map(mapModelInfo)
      .filter((model): model is PiModelInfo => model !== undefined);
    this.modelCache = models;
    this.currentProvider ??= models.find((model) => model.id === this.meta.model)?.provider;
    return models.map((model) => ({
      ...model,
      ...(model.thinkingLevels ? { thinkingLevels: [...model.thinkingLevels] } : {}),
    }));
  }

  async setModel(model: string): Promise<void> {
    this.ensureOpen();
    const target = await this.resolveModelTarget(model);
    const data = await this.rpc.send(
      {
        type: 'set_model',
        provider: target.provider,
        modelId: target.modelId,
      },
      30_000,
    );
    const modelRecord = isRecord(data) ? data : undefined;
    const appliedId = modelRecord ? modelIdFromState(modelRecord) : undefined;
    this.currentProvider = modelRecord ? stringValue(modelRecord.provider) ?? target.provider : target.provider;
    this.meta.model = appliedId ?? target.modelId;
    this.emitMeta();
  }

  async setThinking(level: string): Promise<void> {
    this.ensureOpen();
    await this.rpc.send({ type: 'set_thinking_level', level }, 30_000);
    this.meta.thinking = level;
    this.emitMeta();
  }

  async compact(): Promise<void> {
    this.ensureOpen();
    this.compacting = true;
    this.refreshStatus();
    try {
      await this.rpc.send({ type: 'compact' }, 300_000);
    } finally {
      this.compacting = false;
      this.refreshStatus();
    }
  }

  async close(): Promise<void> {
    if (this.closePromise) return this.closePromise;
    this.closePromise = (async () => {
      this.closed = true;
      this.agentActive = false;
      this.compacting = false;
      this.finalizeInterruptedItems('Session closed');
      try {
        await this.rpc.close();
      } finally {
        this.meta.status = 'closed';
        this.meta.error = undefined;
        this.emitMeta();
      }
    })();
    return this.closePromise;
  }

  private async resolveModelTarget(requested: string): Promise<ModelTarget> {
    const requestedValue = requested.trim();
    if (!requestedValue) throw new Error('A model id is required');

    if (!this.modelCache) {
      const data = await this.rpc.send({ type: 'get_available_models' }, 30_000);
      if (isRecord(data) && Array.isArray(data.models)) {
        this.modelCache = data.models
          .map(mapModelInfo)
          .filter((model): model is PiModelInfo => model !== undefined);
      } else {
        this.modelCache = [];
      }
    }

    const models = this.modelCache;
    const preferred =
      models.find(
        (model) => model.id === requestedValue && (!this.currentProvider || model.provider === this.currentProvider),
      ) ?? models.find((model) => model.id === requestedValue);
    if (preferred) return { provider: preferred.provider, modelId: preferred.id };

    const fullyQualified = models.find((model) => `${model.provider}/${model.id}` === requestedValue);
    if (fullyQualified) return { provider: fullyQualified.provider, modelId: fullyQualified.id };

    const slashIndex = requestedValue.indexOf('/');
    if (slashIndex > 0 && slashIndex < requestedValue.length - 1) {
      return {
        provider: requestedValue.slice(0, slashIndex),
        modelId: requestedValue.slice(slashIndex + 1),
      };
    }

    if (this.currentProvider) {
      return { provider: this.currentProvider, modelId: requestedValue };
    }

    throw new Error(`Could not determine a provider for model: ${requestedValue}`);
  }

  private applyState(state: RawState): void {
    if (state.model) this.meta.model = state.model;
    if (state.provider) this.currentProvider = state.provider;
    if (state.thinking) this.meta.thinking = state.thinking;
    if (!this.nameWasProvided && state.sessionName) this.meta.name = state.sessionName;
  }

  private refreshStatus(): void {
    if (this.closed || this.meta.status === 'error') return;
    const status: SessionStatus = this.agentActive || this.compacting ? 'running' : 'idle';
    if (this.meta.status !== status) {
      this.meta.status = status;
      this.emitMeta();
    }
  }

  private emitMeta(): void {
    const meta = this.snapshot();
    const signature = JSON.stringify(meta);
    if (signature === this.lastMetaSignature) return;
    this.lastMetaSignature = signature;
    this.emit({ sessionId: this.id, kind: 'meta', meta });
  }

  private emit(event: SessionEvent): void {
    try {
      this.emitEvent(event);
    } catch {
      // A renderer listener must not break protocol handling.
    }
  }

  private handleEvent(event: PiEvent): void {
    if (this.closed) return;
    try {
      this.reduceEvent(event);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.addNotice('error', `Could not process pi event ${event.type}: ${message}`);
    }
    this.emit({ sessionId: this.id, kind: 'raw', event });
  }

  private reduceEvent(event: PiEvent): void {
    switch (event.type) {
      case 'agent_start':
        this.agentActive = true;
        this.refreshStatus();
        break;
      case 'agent_settled':
        this.agentActive = false;
        this.finalizeAssistant(false);
        this.refreshStatus();
        break;
      case 'message_start':
        this.handleMessageStart(event.message);
        break;
      case 'message_update':
        this.handleMessageUpdate(event.assistantMessageEvent);
        break;
      case 'message_end':
        this.handleMessageEnd(event.message);
        break;
      case 'tool_execution_start':
        this.handleToolStart(event);
        break;
      case 'tool_execution_update':
        this.handleToolUpdate(event);
        break;
      case 'tool_execution_end':
        this.handleToolEnd(event);
        break;
      case 'queue_update':
        this.handleQueueUpdate(event);
        break;
      case 'compaction_start':
        this.compacting = true;
        this.refreshStatus();
        this.addNotice('info', `Compacting context (${stringValue(event.reason) ?? 'manual'})...`);
        break;
      case 'compaction_end':
        this.handleCompactionEnd(event);
        break;
      case 'auto_retry_start':
        this.addNotice('warn', this.retryStartText(event));
        break;
      case 'auto_retry_end':
        if (event.success === true) {
          this.addNotice('info', `Retry succeeded on attempt ${String(event.attempt ?? '')}`.trim());
        } else {
          this.addNotice(
            'error',
            `Retry failed${event.finalError ? `: ${String(event.finalError)}` : ''}`,
          );
        }
        break;
      case 'summarization_retry_scheduled':
        this.addNotice('warn', this.retryStartText(event, 'Summarization'));
        break;
      case 'summarization_retry_finished':
        this.addNotice('info', 'Summarization retry finished');
        break;
      case 'thinking_level_changed': {
        const level = stringValue(event.level);
        if (level) {
          this.meta.thinking = level;
          this.emitMeta();
        }
        break;
      }
      case 'session_info_changed': {
        const name = stringValue(event.name);
        if (name) {
          this.meta.name = name;
          this.emitMeta();
        }
        break;
      }
      case 'extension_error':
        this.addNotice(
          'error',
          `Extension error${event.event ? ` in ${String(event.event)}` : ''}: ${
            stringValue(event.error) ?? 'Unknown extension failure'
          }`,
        );
        break;
      case 'extension_ui_request':
        this.handleExtensionUi(event);
        break;
      default:
        break;
    }
  }

  private handleMessageStart(messageValue: unknown): void {
    if (!isRecord(messageValue)) return;
    const role = stringValue(messageValue.role);
    if (role === 'user') {
      const text = textFromContent(messageValue.content);
      if (!text) return;
      const item = this.addMessage('user', text, false);
      this.activeUserSeq = item.seq;
      return;
    }

    if (role === 'assistant') {
      this.activeAssistant = { seq: 0, text: '', blocks: new Map() };
      this.syncToolCallsFromMessage(messageValue);
      return;
    }

    if (role === 'toolResult') {
      this.finalizeToolFromResultMessage(messageValue);
    }
  }

  private handleMessageUpdate(updateValue: unknown): void {
    if (!isRecord(updateValue)) return;
    const updateType = stringValue(updateValue.type);
    if (!updateType) return;

    if (updateType === 'text_start') {
      const index = this.contentIndex(updateValue);
      const item = this.ensureAssistantMessage();
      if (this.activeAssistant && !this.activeAssistant.blocks.has(index)) {
        this.activeAssistant.blocks.set(index, '');
      }
      item.text = this.activeAssistant?.text ?? item.text;
      return;
    }

    if (updateType === 'text_delta') {
      const delta = typeof updateValue.delta === 'string' ? updateValue.delta : '';
      const item = this.ensureAssistantMessage();
      this.applyAssistantBlock(this.contentIndex(updateValue), delta, true);
      item.text = this.activeAssistant?.text ?? item.text;
      this.emit({ sessionId: this.id, kind: 'delta', seq: item.seq, text: delta });
      return;
    }

    if (updateType === 'text_end') {
      const text = typeof updateValue.content === 'string' ? updateValue.content : '';
      const item = this.ensureAssistantMessage();
      this.applyAssistantBlock(this.contentIndex(updateValue), text, false);
      item.text = this.activeAssistant?.text ?? text;
      this.emitTranscript(item);
      return;
    }

    if (updateType === 'toolcall_start') {
      const id = stringValue(updateValue.id);
      const name = stringValue(updateValue.toolName) ?? 'tool';
      if (!id) return;
      const tool = this.ensureToolItem(id, name);
      if (tool.call.status !== 'running') {
        tool.call.status = 'pending';
        this.emitTranscript(tool);
      }
      return;
    }

    if (updateType === 'toolcall_end') {
      const call = isRecord(updateValue.toolCall) ? updateValue.toolCall : undefined;
      if (!call) return;
      const id = stringValue(call.id);
      if (!id) return;
      const tool = this.ensureToolItem(id, stringValue(call.name) ?? 'tool');
      tool.call.name = stringValue(call.name) ?? tool.call.name;
      tool.call.input = call.arguments;
      if (tool.call.status !== 'running') tool.call.status = 'pending';
      this.emitTranscript(tool);
    }
  }

  private handleMessageEnd(messageValue: unknown): void {
    if (!isRecord(messageValue)) return;
    const role = stringValue(messageValue.role);

    if (role === 'user') {
      const text = textFromContent(messageValue.content);
      const existing = this.activeUserSeq ? this.itemsBySeq.get(this.activeUserSeq) : undefined;
      if (existing?.kind === 'message') {
        existing.text = text;
        this.emitTranscript(existing);
      } else if (text) {
        this.addMessage('user', text, false);
      }
      this.activeUserSeq = undefined;
      return;
    }

    if (role === 'assistant') {
      const text = textFromContent(messageValue.content);
      const hasMessage = Boolean(this.activeAssistant?.seq) || text.length > 0;
      if (hasMessage) {
        const item = this.ensureAssistantMessage();
        item.text = text;
        item.streaming = false;
        if (this.activeAssistant) this.activeAssistant.text = text;
        this.emitTranscript(item);
      }

      const stopReason = stringValue(messageValue.stopReason);
      const errorMessage = stringValue(messageValue.errorMessage);
      if (stopReason === 'error') {
        this.addNotice('error', errorMessage ?? 'Assistant response failed');
      } else if (stopReason === 'aborted') {
        this.addNotice('info', 'Assistant response aborted');
      }

      this.syncToolCallsFromMessage(messageValue);
      this.activeAssistant = undefined;
      return;
    }

    if (role === 'toolResult') {
      this.finalizeToolFromResultMessage(messageValue);
    }
  }

  private handleToolStart(event: PiEvent): void {
    const id = stringValue(event.toolCallId);
    if (!id) return;
    const name = stringValue(event.toolName) ?? 'tool';
    const item = this.getItemForTool(id, name);
    item.call.name = name;
    item.call.input = event.args ?? item.call.input;
    item.call.status = 'running';
    item.call.error = undefined;
    this.emitTranscript(item);
  }

  private handleToolUpdate(event: PiEvent): void {
    const id = stringValue(event.toolCallId);
    if (!id) return;
    const item = this.getItemForTool(id, stringValue(event.toolName) ?? 'tool');
    item.call.name = stringValue(event.toolName) ?? item.call.name;
    item.call.input = event.args ?? item.call.input;
    item.call.status = 'running';
    item.call.output = toolOutput(event.partialResult);
    this.emitTranscript(item);
  }

  private handleToolEnd(event: PiEvent): void {
    const id = stringValue(event.toolCallId);
    if (!id) return;
    const item = this.getItemForTool(id, stringValue(event.toolName) ?? 'tool');
    item.call.name = stringValue(event.toolName) ?? item.call.name;
    const output = toolOutput(event.result);
    if (output) item.call.output = output;
    const isError = event.isError === true;
    item.call.status = isError ? 'error' : 'ok';
    item.call.error = isError ? item.call.output || 'Tool execution failed' : undefined;
    this.emitTranscript(item);
  }

  private finalizeToolFromResultMessage(messageValue: Record<string, unknown>): void {
    const id = stringValue(messageValue.toolCallId);
    if (!id) return;
    const item = this.getItemForTool(id, stringValue(messageValue.toolName) ?? 'tool');
    item.call.name = stringValue(messageValue.toolName) ?? item.call.name;
    const output = textFromContent(messageValue.content);
    if (output) item.call.output = output;
    const isError = messageValue.isError === true;
    item.call.status = isError ? 'error' : 'ok';
    item.call.error = isError ? item.call.output || 'Tool execution failed' : undefined;
    this.emitTranscript(item);
  }

  private syncToolCallsFromMessage(messageValue: Record<string, unknown>): void {
    if (!Array.isArray(messageValue.content)) return;
    for (const block of messageValue.content) {
      if (!isRecord(block) || block.type !== 'toolCall') continue;
      const id = stringValue(block.id);
      if (!id) continue;
      const item = this.ensureToolItem(id, stringValue(block.name) ?? 'tool');
      item.call.name = stringValue(block.name) ?? item.call.name;
      item.call.input = block.arguments ?? item.call.input;
      this.emitTranscript(item);
    }
  }

  private handleQueueUpdate(event: PiEvent): void {
    const steering = stringList(event.steering);
    const followUp = stringList(event.followUp);
    const addedSteering = this.addedMessages(this.queuedSteering, steering);
    const addedFollowUps = this.addedMessages(this.queuedFollowUps, followUp);
    this.queuedSteering = steering;
    this.queuedFollowUps = followUp;

    if (addedSteering > 0) {
      this.addNotice(
        'info',
        `${addedSteering} steering message${addedSteering === 1 ? '' : 's'} queued`,
      );
    }
    if (addedFollowUps > 0) {
      this.addNotice(
        'info',
        `${addedFollowUps} follow-up message${addedFollowUps === 1 ? '' : 's'} queued`,
      );
    }
  }

  private handleCompactionEnd(event: PiEvent): void {
    this.compacting = false;
    const result = isRecord(event.result) ? event.result : undefined;
    const errorMessage = stringValue(event.errorMessage);
    if (errorMessage) {
      const detail = errorMessage.replace(/^compaction failed:\s*/i, '');
      this.addNotice('error', `Compaction failed: ${detail}`);
    } else if (event.aborted === true) {
      this.addNotice('warn', 'Compaction aborted');
    } else {
      const tokensBefore = typeof result?.tokensBefore === 'number' ? result.tokensBefore : undefined;
      const tokensAfter =
        typeof result?.estimatedTokensAfter === 'number' ? result.estimatedTokensAfter : undefined;
      const detail =
        tokensBefore !== undefined && tokensAfter !== undefined
          ? ` (${tokensBefore.toLocaleString()} -> ${tokensAfter.toLocaleString()} tokens)`
          : '';
      this.addNotice('info', `Context compacted${detail}`);
    }
    this.refreshStatus();
  }

  private retryStartText(event: PiEvent, prefix = 'Retrying'): string {
    const attempt = event.attempt !== undefined ? String(event.attempt) : '?';
    const maxAttempts = event.maxAttempts !== undefined ? String(event.maxAttempts) : '?';
    const delay =
      typeof event.delayMs === 'number' ? ` in ${Math.max(0, Math.round(event.delayMs / 1000))}s` : '';
    const error = stringValue(event.errorMessage);
    return `${prefix} (attempt ${attempt}/${maxAttempts})${delay}${error ? `: ${error}` : ''}`;
  }

  private addedMessages(previous: string[], next: string[]): number {
    const remaining = new Map<string, number>();
    for (const message of previous) {
      remaining.set(message, (remaining.get(message) ?? 0) + 1);
    }

    let added = 0;
    for (const message of next) {
      const count = remaining.get(message) ?? 0;
      if (count > 0) remaining.set(message, count - 1);
      else added += 1;
    }
    return added;
  }

  private handleExtensionUi(event: PiEvent): void {
    const id = stringValue(event.id);
    const method = stringValue(event.method);
    if (!method) return;

    if (method === 'notify') {
      const message = stringValue(event.message) ?? 'Extension notification';
      const notifyType = stringValue(event.notifyType);
      const level = notifyType === 'error' ? 'error' : notifyType === 'warning' ? 'warn' : 'info';
      this.addNotice(level, message);
      return;
    }

    if (['select', 'confirm', 'input', 'editor'].includes(method)) {
      this.addNotice('warn', `Extension requested ${method}; dialog was dismissed automatically`);
      if (id) void this.rpc.sendExtensionResponse({ id, cancelled: true });
    }
  }

  private ensureAssistantMessage(): MessageItem {
    if (this.activeAssistant?.seq) {
      const existing = this.itemsBySeq.get(this.activeAssistant.seq);
      if (existing?.kind === 'message') return existing;
    }

    const item = this.addMessage('assistant', this.activeAssistant?.text ?? '', true);
    this.activeAssistant = { seq: item.seq, text: item.text, blocks: new Map() };
    return item;
  }

  private contentIndex(update: Record<string, unknown>): number {
    return typeof update.contentIndex === 'number' && Number.isFinite(update.contentIndex)
      ? update.contentIndex
      : 0;
  }

  private applyAssistantBlock(index: number, value: string, append: boolean): void {
    if (!this.activeAssistant) return;
    const previous = this.activeAssistant.blocks.get(index) ?? '';
    this.activeAssistant.blocks.set(index, append ? previous + value : value);
    this.activeAssistant.text = [...this.activeAssistant.blocks.entries()]
      .sort(([left], [right]) => left - right)
      .map(([, text]) => text)
      .join('');
  }

  private finalizeAssistant(force: boolean): void {
    if (!this.activeAssistant?.seq) return;
    const existing = this.itemsBySeq.get(this.activeAssistant.seq);
    if (existing?.kind === 'message' && (existing.streaming || force)) {
      existing.text = this.activeAssistant.text;
      existing.streaming = false;
      this.emitTranscript(existing);
    }
  }

  private ensureToolItem(id: string, name: string): ToolItem {
    const existingSeq = this.toolSeqById.get(id);
    if (existingSeq) {
      const existing = this.itemsBySeq.get(existingSeq);
      if (existing?.kind === 'tool') return existing;
    }

    const call: ToolCall = {
      id,
      name,
      status: 'pending',
    };
    const item: ToolItem = { kind: 'tool', seq: this.nextSequence(), call };
    this.transcript.push(item);
    this.itemsBySeq.set(item.seq, item);
    this.toolSeqById.set(id, item.seq);
    this.emitTranscript(item);
    return item;
  }

  private getItemForTool(id: string, name: string): ToolItem {
    const existingSeq = this.toolSeqById.get(id);
    const existing = existingSeq ? this.itemsBySeq.get(existingSeq) : undefined;
    if (existing?.kind === 'tool') return existing;
    return this.ensureToolItem(id, name);
  }

  private addMessage(role: TranscriptRole, text: string, streaming: boolean): MessageItem {
    const item: MessageItem = {
      kind: 'message',
      seq: this.nextSequence(),
      role,
      text,
      ...(streaming ? { streaming: true } : {}),
    };
    this.transcript.push(item);
    this.itemsBySeq.set(item.seq, item);
    this.emitTranscript(item);
    return item;
  }

  private addNotice(level: NoticeItem['level'], text: string): NoticeItem {
    const item: NoticeItem = {
      kind: 'notice',
      seq: this.nextSequence(),
      level,
      text,
    };
    this.transcript.push(item);
    this.itemsBySeq.set(item.seq, item);
    this.emitTranscript(item);
    return item;
  }

  private nextSequence(): number {
    this.sequence += 1;
    return this.sequence;
  }

  private emitTranscript(item: TranscriptItem): void {
    this.emit({ sessionId: this.id, kind: 'transcript', item: cloneItem(item) });
  }

  private finalizeInterruptedItems(reason: string): void {
    for (const item of this.transcript) {
      if (item.kind === 'message' && item.streaming) {
        item.streaming = false;
        this.emitTranscript(item);
      } else if (item.kind === 'tool' && (item.call.status === 'pending' || item.call.status === 'running')) {
        item.call.status = 'error';
        item.call.error = reason;
        this.emitTranscript(item);
      }
    }
    this.activeAssistant = undefined;
    this.activeUserSeq = undefined;
  }

  markProcessFailed(error: Error): void {
    if (this.closed || this.meta.status === 'error') return;
    this.agentActive = false;
    this.compacting = false;
    this.finalizeInterruptedItems(error.message);
    this.meta.status = 'error';
    this.meta.error = error.message;
    this.emitMeta();
    this.emit({ sessionId: this.id, kind: 'error', message: error.message });
    this.addNotice('error', error.message);
  }
}

export class SessionManager {
  private readonly sessions = new Map<string, Session>();
  private readonly emitEvent: (event: SessionEvent) => void;

  constructor(emitEvent: (event: SessionEvent) => void) {
    this.emitEvent = (event) => {
      try {
        emitEvent(event);
      } catch {
        // The main process must keep running if a renderer has already gone away.
      }
    };
  }

  async create(input: CreateSessionInput): Promise<SessionMeta> {
    const cwd = path.resolve(input.cwd);
    const stats = await fs.promises.stat(cwd);
    if (!stats.isDirectory()) throw new Error(`Session cwd is not a directory: ${cwd}`);

    const session = new Session(input, cwd, this.emitEvent);
    try {
      await session.start();
      this.sessions.set(session.id, session);
      return session.snapshot();
    } catch (error) {
      await session.close();
      throw error;
    }
  }

  listSessions(): SessionMeta[] {
    return [...this.sessions.values()].map((session) => session.snapshot());
  }

  async closeSession(id: string): Promise<void> {
    const session = this.getSession(id);
    try {
      await session.close();
    } finally {
      this.sessions.delete(id);
    }
  }

  async closeAll(): Promise<void> {
    const sessions = [...this.sessions.values()];
    this.sessions.clear();
    await Promise.allSettled(sessions.map((session) => session.close()));
  }

  async prompt(id: string, text: string): Promise<void> {
    await this.getSession(id).prompt(text);
  }

  async steer(id: string, text: string): Promise<void> {
    await this.getSession(id).steer(text);
  }

  async followUp(id: string, text: string): Promise<void> {
    await this.getSession(id).followUp(text);
  }

  async abort(id: string): Promise<void> {
    await this.getSession(id).abort();
  }

  getTranscript(id: string): TranscriptItem[] {
    return this.getSession(id).getTranscript();
  }

  async listModels(id: string): Promise<PiModelInfo[]> {
    return this.getSession(id).listModels();
  }

  async setModel(id: string, model: string): Promise<void> {
    await this.getSession(id).setModel(model);
  }

  async setThinking(id: string, level: string): Promise<void> {
    await this.getSession(id).setThinking(level);
  }

  async compact(id: string): Promise<void> {
    await this.getSession(id).compact();
  }

  private getSession(id: string): Session {
    const session = this.sessions.get(id);
    if (!session) throw new Error(`Unknown session: ${id}`);
    return session;
  }
}
