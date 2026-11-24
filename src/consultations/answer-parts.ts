/** The most characters of an expert answer a single read returns (PRD-27 §5.3). 200,000 characters become at most 10 parts. */
export const ANSWER_PART_CHARACTERS = 20_000;
/** A part ends at a line or word break found in the last stretch before the limit, so a sentence is rarely cut. */
const MAX_LOOKBACK = 2_000;
/** How far around a cut the grapheme boundaries are read; a single cluster longer than this is cut at the limit, never inside a surrogate pair. */
const GRAPHEME_WINDOW = 1_000;
const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const isHigh = (code: number) => code >= 0xd800 && code <= 0xdbff;
const isLow = (code: number) => code >= 0xdc00 && code <= 0xdfff;

/** The largest cut in (start, cut] that falls between two grapheme clusters, so no pair, combining mark or emoji sequence is split. */
function safeCut(text: string, start: number, cut: number): number {
  const base = Math.max(start, cut - GRAPHEME_WINDOW);
  const region = text.slice(base, Math.min(text.length, cut + GRAPHEME_WINDOW));
  let best = -1;
  for (const { index } of segmenter.segment(region)) {
    const boundary = base + index;
    if (boundary > cut) break;
    if (boundary > start) best = boundary;
  }
  if (best > 0) return best;
  return isLow(text.charCodeAt(cut)) && isHigh(text.charCodeAt(cut - 1)) ? cut - 1 : cut;
}

/**
 * Splits an answer into parts of at most `limit` characters. The parts joined are identical to the text (nothing lost, nothing
 * repeated), none starts inside a surrogate pair or a grapheme cluster, and a part prefers to end after a line break, then after
 * whitespace, within the last tenth of the limit (at most 2,000 characters). An empty text is one empty part.
 */
export function splitAnswer(text: string, limit = ANSWER_PART_CHARACTERS): string[] {
  if (!Number.isInteger(limit) || limit < 2) throw new RangeError('ANSWER_PART_LIMIT_INVALID');
  const lookback = Math.max(1, Math.min(MAX_LOOKBACK, Math.floor(limit / 10)));
  const parts: string[] = [];
  let start = 0;
  while (text.length - start > limit) {
    let cut = start + limit;
    const floor = Math.max(start + 1, cut - lookback);
    let preferred = -1;
    for (let i = cut - 1; i >= floor && preferred < 0; i--) if (text[i] === '\n') preferred = i + 1;
    for (let i = cut - 1; i >= floor && preferred < 0; i--) if (/\s/.test(text[i]!)) preferred = i + 1;
    if (preferred > 0) cut = preferred;
    cut = safeCut(text, start, cut);
    parts.push(text.slice(start, cut));
    start = cut;
  }
  parts.push(text.slice(start));
  return parts;
}
