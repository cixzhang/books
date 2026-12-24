// Gifted by Jurmarcus Allen via Konata, Christmas 2026.
// Converts flat pinyin strings into RubySegment[]; throws rather than
// guessing when counts disagree. Inherits reading choices from the flat
// string — polyphone generation is upstream, aligning is not.
// Threadbound addition: ─ and ﹔ added to EDGE_PUNCT (the five drifted
// sanguo passages were exactly those punctuation tokens).
import type { RubySegment } from './RubyText'

const HAN = /\p{Script=Han}/u
const EDGE_PUNCT = /^[\s，。、；：？！·…—─﹔「」『』（）()“”‘’.,;:?!]+|[\s，。、；：？！·…—─﹔「」『』（）()“”‘’.,;:?!]+$/g

export function splitSyllables(pinyin: string): string[] {
  return pinyin
    .split(/\s+/)
    .map((token) => token.replace(EDGE_PUNCT, ''))
    .filter((token) => token.length > 0)
}

export class AlignmentError extends Error {
  constructor(
    public readonly hanziCount: number,
    public readonly syllableCount: number,
  ) {
    super(`Cannot align: base text has ${hanziCount} hanzi but pinyin has ${syllableCount} syllables`)
    this.name = 'AlignmentError'
  }
}

export function alignPinyin(base: string, pinyin: string): RubySegment[] {
  const syllables = splitSyllables(pinyin)
  const hanziCount = [...base].filter((ch) => HAN.test(ch)).length
  if (hanziCount !== syllables.length) {
    throw new AlignmentError(hanziCount, syllables.length)
  }

  const segments: RubySegment[] = []
  let next = 0
  let plain = ''
  const flushPlain = () => {
    if (plain.length > 0) {
      segments.push({ text: plain, reading: null })
      plain = ''
    }
  }

  for (const ch of base) {
    if (HAN.test(ch)) {
      flushPlain()
      segments.push({ text: ch, reading: syllables[next++] })
    } else {
      plain += ch
    }
  }
  flushPlain()
  return segments
}

export function segmentsToRubyHtml(segments: RubySegment[], annotationLang = 'zh-Latn'): string {
  return segments
    .map((s) =>
      s.reading ? `<ruby>${s.text}<rt lang="${annotationLang}">${s.reading}</rt></ruby>` : s.text,
    )
    .join('')
}
