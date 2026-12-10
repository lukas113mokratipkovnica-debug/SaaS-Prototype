import type { AssistantAnswer, SpeechToText, TextToSpeech, VoiceAccess, VoiceEvent, VoiceFailure } from './ports.js';
import { PhraseSegmenter } from './segmenter.js';

export interface VoiceLimits {
  /** Longest accepted transcript, in characters. */
  maxTranscriptChars: number;
  /** Longest answer that is spoken, in characters; the rest is dropped. */
  maxAnswerChars: number;
  /** Phrases waiting for playback while the answer still streams. */
  maxQueuedPhrases: number;
}
export const DEFAULT_VOICE_LIMITS: VoiceLimits = {
  maxTranscriptChars: 2000,
  maxAnswerChars: 4000,
  maxQueuedPhrases: 12,
};

export interface VoiceDeps {
  stt: SpeechToText;
  tts: TextToSpeech;
  assistant: AssistantAnswer;
  limits?: Partial<VoiceLimits>;
  onEvent?: (event: VoiceEvent) => void;
}

export type VoiceTurnResult =
  | { status: 'ok'; transcript: string; answer: string; phrases: number }
  | { status: 'aborted' }
  | { status: 'failed'; reason: VoiceFailure };

class Failure extends Error {
  constructor(
    readonly reason: VoiceFailure,
    options?: ErrorOptions,
  ) {
    super(reason, options);
  }
}

/** A bounded FIFO between the answer stream and playback. */
class PhraseQueue {
  private items: string[] = [];
  private closed = false;
  private waiters: (() => void)[] = [];
  constructor(private readonly capacity: number) {}
  private wake(): void {
    for (const w of this.waiters.splice(0)) w();
  }
  private wait(): Promise<void> {
    return new Promise((resolve) => this.waiters.push(resolve));
  }
  async push(item: string, signal: AbortSignal): Promise<void> {
    while (this.items.length >= this.capacity) {
      if (signal.aborted) return;
      await this.wait();
    }
    this.items.push(item);
    this.wake();
  }
  close(): void {
    this.closed = true;
    this.wake();
  }
  async pull(signal: AbortSignal): Promise<string | null> {
    for (;;) {
      const next = this.items.shift();
      if (next !== undefined) {
        this.wake();
        return next;
      }
      if (this.closed || signal.aborted) return null;
      await this.wait();
    }
  }
}

/**
 * One half-duplex turn: listen, ask the assistant, speak the answer phrase by phrase.
 * The microphone is not read while speaking. A failure at any step ends the turn with a typed reason.
 */
export async function runVoiceTurn(
  deps: VoiceDeps,
  access: VoiceAccess,
  signal: AbortSignal,
): Promise<VoiceTurnResult> {
  const limits = { ...DEFAULT_VOICE_LIMITS, ...deps.limits };
  const emit = (event: VoiceEvent) => deps.onEvent?.(event);
  const inner = new AbortController();
  const stop = () => {
    inner.abort();
  };
  signal.addEventListener('abort', stop, { once: true });
  if (signal.aborted) inner.abort();
  try {
    emit({ type: 'listening' });
    let transcript: string;
    try {
      transcript = (await deps.stt.listen(inner.signal)).trim();
    } catch (cause) {
      if (inner.signal.aborted) throw new DOMException('aborted', 'AbortError');
      throw new Failure('stt_failed', { cause });
    }
    if (!transcript) throw new Failure('empty_transcript');
    if (transcript.length > limits.maxTranscriptChars) throw new Failure('transcript_too_long');
    emit({ type: 'heard', chars: transcript.length });

    emit({ type: 'answering' });
    const queue = new PhraseQueue(limits.maxQueuedPhrases);
    const segmenter = new PhraseSegmenter();
    let answer = '';
    let phrases = 0;

    const produce = async (): Promise<void> => {
      try {
        for await (const delta of deps.assistant(access, transcript, inner.signal)) {
          if (inner.signal.aborted) return;
          const room = limits.maxAnswerChars - answer.length;
          if (room <= 0) break;
          const piece = delta.slice(0, room);
          answer += piece;
          for (const phrase of segmenter.feed(piece)) await queue.push(phrase, inner.signal);
        }
        for (const phrase of segmenter.flush()) await queue.push(phrase, inner.signal);
      } catch (cause) {
        if (inner.signal.aborted) return;
        throw new Failure('assistant_failed', { cause });
      } finally {
        queue.close();
      }
    };
    const consume = async (): Promise<void> => {
      for (;;) {
        const phrase = await queue.pull(inner.signal);
        if (phrase === null) return;
        try {
          await deps.tts.speak(phrase, inner.signal);
        } catch (cause) {
          if (inner.signal.aborted) return;
          throw new Failure('tts_failed', { cause });
        }
        phrases += 1;
        emit({ type: 'spoke', phrases });
      }
    };

    const results = await Promise.allSettled([produce(), consume()]);
    const rejected = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    if (rejected) {
      inner.abort();
      throw rejected.reason;
    }
    if (inner.signal.aborted) throw new DOMException('aborted', 'AbortError');
    answer = answer.trim();
    if (!answer) throw new Failure('empty_answer');
    emit({ type: 'done', chars: answer.length, phrases });
    return { status: 'ok', transcript, answer, phrases };
  } catch (error) {
    if (error instanceof Failure) {
      emit({ type: 'failed', reason: error.reason });
      return { status: 'failed', reason: error.reason };
    }
    if (signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) {
      emit({ type: 'aborted' });
      return { status: 'aborted' };
    }
    throw error;
  } finally {
    signal.removeEventListener('abort', stop);
  }
}

export interface SessionOptions {
  /** Utterances (compared lowercase, without punctuation) that end the session. Supplied per language by the caller. */
  exitPhrases: readonly string[];
  /** Consecutive failed turns before the session stops. */
  maxConsecutiveFailures?: number;
}

const normalizeExit = (s: string) =>
  s
    .toLowerCase()
    .replace(/[\p{P}\s]+/gu, ' ')
    .trim();

/** Repeats turns until an exit phrase, an abort, or too many consecutive failures. */
export async function runVoiceSession(
  deps: VoiceDeps,
  access: VoiceAccess,
  options: SessionOptions,
  signal: AbortSignal,
): Promise<{ turns: number; stoppedBy: 'exit' | 'aborted' | 'failures' }> {
  const maxFailures = options.maxConsecutiveFailures ?? 5;
  const exits = new Set(options.exitPhrases.map(normalizeExit));
  let turns = 0;
  let failures = 0;
  const state = { exited: false };
  // Exit phrases are recognized on the transcript before the assistant is asked.
  const guarded: VoiceDeps = {
    ...deps,
    assistant: async function* (a, utterance, s) {
      if (exits.has(normalizeExit(utterance))) {
        state.exited = true;
        return;
      }
      yield* deps.assistant(a, utterance, s);
    },
  };
  while (!signal.aborted) {
    const result = await runVoiceTurn(guarded, access, signal);
    if (state.exited) return { turns, stoppedBy: 'exit' };
    if (result.status === 'aborted') return { turns, stoppedBy: 'aborted' };
    if (result.status === 'failed') {
      failures += 1;
      if (failures >= maxFailures) return { turns, stoppedBy: 'failures' };
      continue;
    }
    failures = 0;
    turns += 1;
  }
  return { turns, stoppedBy: 'aborted' };
}
