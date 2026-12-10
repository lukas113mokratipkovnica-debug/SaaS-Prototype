// Deterministic unit tests with fake speech ports (TEST DOUBLES): no audio, network or model is involved.
import { describe, expect, it } from 'vitest';
import { PhraseSegmenter, UtteranceAssembler, runVoiceSession, runVoiceTurn } from './index.js';
import type { AssistantAnswer, SpeechToText, TextToSpeech, VoiceAccess, VoiceEvent } from './index.js';

const access: VoiceAccess = { userId: 'u1', workspaceId: 'w1', correlationId: 'c1' };
const live = () => new AbortController().signal;

const stt = (...texts: string[]): SpeechToText => {
  const queue = [...texts];
  return {
    listen: () => {
      const next = queue.shift();
      return next === undefined ? Promise.reject(new Error('no more speech')) : Promise.resolve(next);
    },
  };
};
async function* chunks(...parts: string[]): AsyncGenerator<string> {
  for (const part of parts) yield await Promise.resolve(part);
}
const recorder = () => {
  const spoken: string[] = [];
  const tts: TextToSpeech = {
    speak: (text) => {
      spoken.push(text);
      return Promise.resolve();
    },
  };
  return { spoken, tts };
};
const onAbort = (signal: AbortSignal, fn: () => void) => {
  signal.addEventListener('abort', fn, { once: true });
};

describe('UtteranceAssembler', () => {
  it('joins final segments and ignores duplicates until the utterance ends', () => {
    const a = new UtteranceAssembler();
    expect(a.feed({ kind: 'final', text: 'hello', startMs: 0, durationMs: 500 })).toBeNull();
    expect(a.feed({ kind: 'final', text: 'hello', startMs: 0, durationMs: 500 })).toBeNull();
    expect(a.feed({ kind: 'final', text: 'world', startMs: 600, durationMs: 400 })).toBeNull();
    expect(a.feed({ kind: 'utterance_end', lastWordEndMs: 1000 })).toBe('hello world');
    expect(a.feed({ kind: 'utterance_end' })).toBeNull();
  });
  it('ignores a stale end marker and empty segments', () => {
    const a = new UtteranceAssembler();
    a.feed({ kind: 'final', text: '  ', startMs: 0, durationMs: 100 });
    a.feed({ kind: 'final', text: 'late words', startMs: 2000, durationMs: 500 });
    expect(a.feed({ kind: 'utterance_end', lastWordEndMs: 800 })).toBeNull();
    expect(a.feed({ kind: 'utterance_end', lastWordEndMs: -1 })).toBeNull();
    expect(a.feed({ kind: 'final', text: 'done', startMs: 2600, durationMs: 100, endsUtterance: true })).toBe(
      'late words done',
    );
  });
});

describe('PhraseSegmenter', () => {
  it('cuts at sentence ends and flushes the rest', () => {
    const s = new PhraseSegmenter();
    expect(s.feed('First one. Second')).toEqual(['First one.']);
    expect(s.feed(' one! And a tail')).toEqual(['Second one!']);
    expect(s.flush()).toEqual(['And a tail']);
  });
  it('splits an overlong run on a space and rejects a tiny limit', () => {
    const s = new PhraseSegmenter(30);
    const out = s.feed('aaaa bbbb cccc dddd eeee ffff gggg hhhh');
    expect(out.length).toBeGreaterThan(0);
    for (const part of out) expect(part.length).toBeLessThanOrEqual(30);
    expect(() => new PhraseSegmenter(5)).toThrow(RangeError);
  });
});

describe('runVoiceTurn', () => {
  it('listens, streams the assistant answer and speaks it phrase by phrase in order', async () => {
    const { spoken, tts } = recorder();
    const seen: unknown[] = [];
    const assistant: AssistantAnswer = (a, u) => {
      seen.push([a, u]);
      return chunks('It works by ', 'pressure. Then ', 'it moves.');
    };
    const events: VoiceEvent[] = [];
    const r = await runVoiceTurn(
      { stt: stt(' how does it work '), tts, assistant, onEvent: (e) => events.push(e) },
      access,
      live(),
    );
    expect(r).toEqual({
      status: 'ok',
      transcript: 'how does it work',
      answer: 'It works by pressure. Then it moves.',
      phrases: 2,
    });
    expect(spoken).toEqual(['It works by pressure.', 'Then it moves.']);
    expect(seen).toEqual([[access, 'how does it work']]);
    expect(events.map((e) => e.type)).toEqual(['listening', 'heard', 'answering', 'spoke', 'spoke', 'done']);
    expect(JSON.stringify(events)).not.toContain('pressure');
  });

  it.each([
    ['empty transcript', stt('   '), 'empty_transcript'],
    ['transcript too long', stt('x'.repeat(2001)), 'transcript_too_long'],
    ['speech provider failure', stt(), 'stt_failed'],
  ] as const)('fails with a typed reason: %s', async (_name, speech, reason) => {
    const { spoken, tts } = recorder();
    expect(await runVoiceTurn({ stt: speech, tts, assistant: () => chunks('x') }, access, live())).toEqual({
      status: 'failed',
      reason,
    });
    expect(spoken).toEqual([]);
  });

  it('reports assistant, empty-answer and speech output failures', async () => {
    const { tts } = recorder();
    const boom: AssistantAnswer = async function* () {
      yield await Promise.resolve('Start. ');
      throw new Error('model down');
    };
    expect(await runVoiceTurn({ stt: stt('q'), tts, assistant: boom }, access, live())).toEqual({
      status: 'failed',
      reason: 'assistant_failed',
    });
    expect(await runVoiceTurn({ stt: stt('q'), tts, assistant: () => chunks('  ') }, access, live())).toEqual({
      status: 'failed',
      reason: 'empty_answer',
    });
    const badTts: TextToSpeech = { speak: () => Promise.reject(new Error('speaker gone')) };
    expect(
      await runVoiceTurn({ stt: stt('q'), tts: badTts, assistant: () => chunks('One. Two.') }, access, live()),
    ).toEqual({ status: 'failed', reason: 'tts_failed' });
  });

  it('caps the spoken answer length', async () => {
    const { spoken, tts } = recorder();
    const r = await runVoiceTurn(
      { stt: stt('q'), tts, assistant: () => chunks('Aaaa. Bbbb. Cccc. Dddd.'), limits: { maxAnswerChars: 12 } },
      access,
      live(),
    );
    expect(r.status).toBe('ok');
    expect(spoken.join(' ').length).toBeLessThanOrEqual(12);
  });

  it('aborts while listening and while speaking, and stops the assistant', async () => {
    const c1 = new AbortController();
    const hanging: SpeechToText = {
      listen: (s) =>
        new Promise((_resolve, reject) => {
          onAbort(s, () => {
            reject(new Error('aborted'));
          });
        }),
    };
    const first = runVoiceTurn({ stt: hanging, tts: recorder().tts, assistant: () => chunks('x') }, access, c1.signal);
    c1.abort();
    expect(await first).toEqual({ status: 'aborted' });

    const c2 = new AbortController();
    let stopped = false;
    const slow: AssistantAnswer = async function* (_a, _u, s) {
      try {
        yield await Promise.resolve('One. ');
        await new Promise((_resolve, reject) => {
          onAbort(s, () => {
            reject(new Error('stop'));
          });
        });
      } finally {
        stopped = true;
      }
    };
    const tts: TextToSpeech = {
      speak: () => {
        c2.abort();
        return Promise.resolve();
      },
    };
    expect(await runVoiceTurn({ stt: stt('q'), tts, assistant: slow }, access, c2.signal)).toEqual({
      status: 'aborted',
    });
    expect(stopped).toBe(true);
  });

  it('applies back-pressure: a slow speaker never lets the queue exceed its bound', async () => {
    let produced = 0;
    let spokenCount = 0;
    let queuedMax = 0;
    const assistant: AssistantAnswer = async function* () {
      for (let i = 0; i < 20; i++) {
        produced++;
        queuedMax = Math.max(queuedMax, produced - spokenCount);
        yield await Promise.resolve(`S${String(i)}. `);
      }
    };
    const tts: TextToSpeech = {
      speak: async () => {
        await new Promise((resolve) => setTimeout(resolve, 1));
        spokenCount++;
      },
    };
    const r = await runVoiceTurn({ stt: stt('q'), tts, assistant, limits: { maxQueuedPhrases: 3 } }, access, live());
    expect(r.status).toBe('ok');
    expect(spokenCount).toBe(20);
    expect(queuedMax).toBeLessThanOrEqual(5);
  });
});

describe('runVoiceSession', () => {
  it('stops on an exit phrase without asking the assistant, and counts good turns', async () => {
    const { tts } = recorder();
    let asked = 0;
    const assistant: AssistantAnswer = () => {
      asked++;
      return chunks('Fine.');
    };
    const r = await runVoiceSession(
      { stt: stt('one', 'two', 'Stop assistant!'), tts, assistant },
      access,
      { exitPhrases: ['stop assistant'] },
      live(),
    );
    expect(r).toEqual({ turns: 2, stoppedBy: 'exit' });
    expect(asked).toBe(2);
  });

  it('stops after the configured number of consecutive failures and resets on success', async () => {
    const { tts } = recorder();
    const r = await runVoiceSession(
      { stt: stt('', '', ''), tts, assistant: () => chunks('x') },
      access,
      { exitPhrases: [], maxConsecutiveFailures: 3 },
      live(),
    );
    expect(r).toEqual({ turns: 0, stoppedBy: 'failures' });
    const mixed = await runVoiceSession(
      { stt: stt('', 'ok', '', '', 'bye'), tts, assistant: () => chunks('Fine.') },
      access,
      { exitPhrases: ['bye'], maxConsecutiveFailures: 3 },
      live(),
    );
    expect(mixed).toEqual({ turns: 1, stoppedBy: 'exit' });
  });

  it('returns aborted when the signal is already aborted', async () => {
    const c = new AbortController();
    c.abort();
    const r = await runVoiceSession(
      { stt: stt('x'), tts: recorder().tts, assistant: () => chunks('x') },
      access,
      { exitPhrases: [] },
      c.signal,
    );
    expect(r).toEqual({ turns: 0, stoppedBy: 'aborted' });
  });
});
