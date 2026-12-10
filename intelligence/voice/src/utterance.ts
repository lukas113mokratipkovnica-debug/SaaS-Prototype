/** Provider-neutral transcript events, mapped from a speech provider by its adapter. */
export type TranscriptEvent =
  | { kind: 'final'; text: string; startMs: number; durationMs: number; endsUtterance?: boolean }
  | { kind: 'utterance_end'; lastWordEndMs?: number | null };

/** Collects finalized segments and returns the whole utterance once the provider says it ended. */
export class UtteranceAssembler {
  private parts: string[] = [];
  private seen = new Set<string>();
  private lastEnd: number | null = null;

  /** Returns the utterance text when it is complete, otherwise null. */
  feed(event: TranscriptEvent): string | null {
    if (event.kind === 'final') {
      const text = event.text.trim();
      if (text) {
        const key = `${event.startMs}|${event.durationMs}|${text}`;
        if (!this.seen.has(key)) {
          this.seen.add(key);
          this.parts.push(text);
        }
        this.lastEnd = event.startMs + event.durationMs;
      }
      return event.endsUtterance ? this.finish() : null;
    }
    // A stale end marker that precedes speech we already collected is ignored.
    const end = event.lastWordEndMs;
    if (end === -1) return null;
    if (end != null && this.lastEnd != null && end + 20 < this.lastEnd) return null;
    return this.finish();
  }

  private finish(): string | null {
    const text = this.parts.join(' ').trim();
    this.parts = [];
    this.seen.clear();
    this.lastEnd = null;
    return text || null;
  }
}
