const SENTENCE_END = /[.!?…]["”’)]*\s+|\n+/u;

/** Splits streamed text into short phrases a speech engine can start on early. */
export class PhraseSegmenter {
  private buffer = '';
  constructor(private readonly limit = 240) {
    if (!Number.isInteger(limit) || limit < 20) throw new RangeError('limit must be an integer of at least 20');
  }

  feed(delta: string): string[] {
    this.buffer += delta;
    const out: string[] = [];
    while (this.buffer) {
      const m = SENTENCE_END.exec(this.buffer);
      let cut: number;
      if (m && m.index + m[0].length <= this.limit) {
        cut = m.index + m[0].length;
      } else if (this.buffer.length >= this.limit) {
        cut = this.buffer.lastIndexOf(' ', this.limit);
        if (cut < this.limit / 2) cut = this.limit;
      } else {
        break;
      }
      const part = this.buffer.slice(0, cut).trim();
      this.buffer = this.buffer.slice(cut).trimStart();
      if (part) out.push(part);
    }
    return out;
  }

  flush(): string[] {
    const rest = this.buffer.trim();
    this.buffer = '';
    return rest ? [rest] : [];
  }
}
