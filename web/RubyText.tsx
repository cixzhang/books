// Gifted by Jurmarcus Allen via Konata, Christmas 2026 — generalized
// from Allen's Japanese-study library (jisho) SimpleJapaneseText.
// Per-character ruby annotation: {text, reading?} segments rendered as
// real <ruby><rt> markup. Script-agnostic (pinyin / zhuyin / furigana).
import type React from 'react';

export interface RubySegment {
  text: string
  reading?: string | null
}

export type RubyPosition = 'over' | 'inter-character'

export interface RubyTextProps {
  segments: RubySegment[]
  surface?: string
  showRuby?: boolean
  annotationLang?: string
  position?: RubyPosition
  className?: string
  style?: React.CSSProperties
}

export function RubyText({
  segments,
  surface,
  showRuby = true,
  annotationLang,
  position = 'over',
  className,
  style,
}: RubyTextProps) {
  if (!showRuby || segments.length === 0) {
    const plain = segments.length > 0 ? segments.map((s) => s.text).join('') : (surface ?? '')
    return (
      <span className={className} style={style}>
        {plain}
      </span>
    )
  }

  const rubyStyle: React.CSSProperties =
    position === 'inter-character' ? { rubyPosition: 'inter-character' } as React.CSSProperties : {}

  return (
    <span className={className} style={style}>
      {segments.map((segment, index) =>
        segment.reading ? (
          <ruby key={index} style={rubyStyle}>
            {segment.text}
            <rt lang={annotationLang}>{segment.reading}</rt>
          </ruby>
        ) : (
          <span key={index}>{segment.text}</span>
        ),
      )}
    </span>
  )
}

export function segmentsToText(segments: RubySegment[]): string {
  return segments.map((s) => s.text).join('')
}
