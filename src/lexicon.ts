import { readFileSync } from 'node:fs';
// English word frequency list (own data, training/vocab). Rank 1 is the most frequent word.
const FILE = new URL('../training/vocab/english_frequency_list.txt', import.meta.url);
let ranks: Map<string, number> | undefined;
function load(): Map<string, number> {
  if (ranks) return ranks;
  const map = new Map<string, number>();
  for (const line of readFileSync(FILE, 'utf8').split('\n')) {
    const word = line.split('\t')[0]?.trim();
    if (word && !map.has(word)) map.set(word, map.size + 1);
  }
  return (ranks = map);
}
export function lexiconSize(): number { return load().size; }
/** Frequency rank of a lowercase word (1 = most frequent), or null when the word is not in the list. */
export function rank(word: string): number | null { return load().get(word) ?? null; }
/** How informative a word is for matching: grows with rarity; words outside the list weigh the most. */
export function rarityWeight(word: string): number {
  const map = load();
  return Math.log2(2 + (map.get(word) ?? map.size + 1));
}
