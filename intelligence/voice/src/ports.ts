/**
 * Ports of the voice layer. Speech providers and the assistant are injected, so this package has no
 * network code and no provider names. The workspace and user come from the verified session
 * (`access`), never from audio or transcript text.
 */
export interface VoiceAccess {
  readonly userId: string;
  readonly workspaceId: string;
  readonly correlationId: string;
}

/** Listens for one utterance and returns its final text. Rejects when aborted or on a provider failure. */
export interface SpeechToText {
  listen(signal: AbortSignal): Promise<string>;
}

/** Speaks one short phrase and resolves when playback ended. */
export interface TextToSpeech {
  speak(text: string, signal: AbortSignal): Promise<void>;
}

/** The platform assistant: answers a user utterance as a stream of text pieces. */
export type AssistantAnswer = (access: VoiceAccess, utterance: string, signal: AbortSignal) => AsyncIterable<string>;

export interface VoiceEvent {
  readonly type: 'listening' | 'heard' | 'answering' | 'spoke' | 'done' | 'failed' | 'aborted';
  /** Lengths and counts only; transcript and answer text are never put into events. */
  readonly chars?: number;
  readonly phrases?: number;
  readonly reason?: VoiceFailure;
}

export type VoiceFailure =
  'empty_transcript' | 'transcript_too_long' | 'stt_failed' | 'assistant_failed' | 'tts_failed' | 'empty_answer';
