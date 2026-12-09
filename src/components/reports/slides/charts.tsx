'use client'

import { useEffect, useRef, useState } from 'react'
import { ChartTooltip, useChartTooltip, formatTipValue } from '@/components/ui/ChartTooltip'
import type { CSSProperties } from 'react'
import { CoverColors } from '@/lib/reports/cover/colors'
import {
  ChartConfig, Series, LineSeries, BarSeries, resolveBarData, resolveLineData, chartIcon, chartSummary,
  groupBarSeries, SENTIMENT_PALETTES, fmtChartValue, dateTickIndexes, stacksDateLabel,
  type ValueLabels, type DateTicks,
} from '@/lib/reports/data/chartData'
import { AxisScale, compactNum, cloudWordsFrom, CloudWordData } from '@/lib/reports/data/chartTypes'
import { computeWordCloud, WC_W, WC_H, WC_FONT, type PlacedWord } from '@/lib/reports/data/wordcloudLayout'
import { useReportChart } from '@/lib/reports/data/metricsContext'
import { PJ, Card, CardLabel, Placeholder } from './parts'

function ChartLegend({ series }: { series: Series[] }) {
  return (
    <div className="flex flex-wrap" style={{ gap: '0.6cqh 1.6cqw', marginBottom: '1cqh' }}>
      {series.map(s => (
        <div key={s.name} className="flex items-center" style={{ gap: '0.5cqw' }}>
          <span style={{ width: '1.2cqw', height: '1.2cqw', borderRadius: '999px', background: s.color }} />
          <span style={{ fontSize: '1.1cqw', fontWeight: 600, color: '#64748b', ...PJ }}>{s.name}</span>
        </div>
      ))}
    </div>
  )
}

const Y_AXIS_W = '5cqw'
const BAR_SCALE: AxisScale = { min: 0, max: 100, ticks: [100, 75, 50, 25, 0] }

interface Axis { scale: AxisScale; color: string; pct?: boolean }

// Axis tick text — percent axes carry "%" so an ER axis doesn't read as a count.
const tickText = (t: number, pct?: boolean) => compactNum(t) + (pct ? '%' : '')

// Value labels (deck slide 15) are HTML laid over the SVG, not <text> inside it:
// the plot SVG uses preserveAspectRatio="none", so text in it would be squashed.
// Positions are percentages of the plot box.
const VALUE_LABEL_STYLE: CSSProperties = {
  position: 'absolute', fontSize: '0.85cqw', fontWeight: 700, lineHeight: 1,
  whiteSpace: 'nowrap', pointerEvents: 'none', ...PJ,
}

// Label mana yang muncul di sumbu-X; sisanya dikosongkan supaya sebulan penuh
// tidak menyesaki sumbu. `ticks` hanya berlaku untuk chart harian — kategori bar
// seperti nama pillar selalu memakai penjarangan 'default' karena tulisannya
// panjang, bukan angka tanggal.
function sampleLabels(labels: string[], ticks?: DateTicks): string[] {
  if (labels.length <= 8 && (!ticks || ticks === 'default')) return labels
  const keep = dateTickIndexes(labels.length, ticks)
  return labels.map((l, i) => (keep.has(i) ? l : ''))
}

// Ukuran label sumbu-X. 31 label tidak muat pada 1.0cqw — tiap slot hanya ~3%
// lebar chart — jadi mode 'daily' mengecilkan hurufnya sampai dua digit masih
// muat. 'weekly' hanya ~6 label, jadi tetap ukuran penuh.
//
// Label yang ditumpuk dua baris ("01" di atas "Nov") sudah hemat tempat sendiri,
// jadi tidak perlu diperkecil sampai 0.62cqw — berhenti di 0.8cqw supaya tetap
// terbaca.
const xLabelFontSize = (count: number, ticks?: DateTicks, stacked = false): string => {
  if (ticks !== 'daily') return '1.0cqw'
  if (stacked) return count > 20 ? '0.8cqw' : '1.0cqw'
  return count > 20 ? '0.62cqw' : count > 12 ? '0.8cqw' : '1.0cqw'
}

// Vertical axis ticks (real values, colored to match the series they scale).
function AxisTicks({ axis, side }: { axis: Axis; side: 'left' | 'right' }) {
  return (
    <div
      className={`flex flex-col justify-between ${side === 'left' ? 'items-end' : 'items-start'}`}
      style={{ width: Y_AXIS_W, flexShrink: 0, [side === 'left' ? 'paddingRight' : 'paddingLeft']: '0.8cqw' }}
    >
      {axis.scale.ticks.map((t, i) => (
        <span key={i} style={{ fontSize: '0.95cqw', color: axis.color, opacity: 0.85, lineHeight: 1, ...PJ }}>{tickText(t, axis.pct)}</span>
      ))}
    </div>
  )
}

/**
 * Chart frame with a real value axis on the left (series[0]) and, when a second
 * metric is present, a second value axis on the right (series[1]) — dual-axis so
 * two metrics of very different magnitude each stay readable. Gridlines follow
 * the left axis; x-axis labels are sampled to avoid crowding.
 *
 * For HORIZONTAL bars the axes swap: category labels move to the left (Y) and the
 * value ticks run along the bottom (X), with vertical gridlines.
 */
function ChartFrame({ labels, left, right, horizontal, dateTicks, stackDates = false, children }: { labels: string[]; left: Axis; right?: Axis; horizontal?: boolean; dateTicks?: DateTicks; stackDates?: boolean; children: React.ReactNode }) {
  const ticks = left.scale.ticks
  if (horizontal) {
    const valTicks = [...ticks].reverse() // min→max, left→right along the bottom value axis
    return (
      <div className="w-full h-full flex flex-col">
        <div className="flex-1 min-h-0 flex">
          {/* category axis (left) — aligned to the horizontal bands */}
          <div className="flex flex-col" style={{ width: Y_AXIS_W, flexShrink: 0, paddingRight: '0.8cqw' }}>
            {labels.map((l, i) => (
              <span key={i} className="truncate flex items-center justify-end" style={{ flex: 1, fontSize: '0.95cqw', fontWeight: 600, color: '#94a3b8', ...PJ }} title={l}>{l}</span>
            ))}
          </div>
          {/* plot with vertical gridlines */}
          <div className="flex-1 relative" style={{ borderLeft: '1px solid #e2e8f0', borderBottom: '1px solid #e2e8f0' }}>
            {ticks.slice(1, -1).map((_, i) => (
              <div key={i} className="absolute top-0 bottom-0" style={{ left: `${((i + 1) / (ticks.length - 1)) * 100}%`, width: '1px', background: '#f1f3f5' }} />
            ))}
            <div className="absolute inset-0">{children}</div>
          </div>
        </div>
        {/* value axis (bottom) */}
        <div className="flex" style={{ marginTop: '0.6cqh' }}>
          <div style={{ width: Y_AXIS_W, flexShrink: 0 }} />
          <div className="flex-1 flex justify-between">
            {valTicks.map((t, i) => (
              <span key={i} style={{ fontSize: '0.95cqw', color: left.color, opacity: 0.85, ...PJ }}>{tickText(t, left.pct)}</span>
            ))}
          </div>
        </div>
      </div>
    )
  }
  const shown = sampleLabels(labels, dateTicks)
  const xFont = xLabelFontSize(labels.length, dateTicks, stackDates)

  // "01 Nov" ditumpuk jadi dua baris (tanggal di atas, bulan di bawah): sebulan
  // penuh tidak muat kalau ditulis mendatar, dan memperkecil hurufnya sampai muat
  // membuatnya tidak terbaca. Hanya untuk label tanggal — kategori bar seperti
  // "Tiong Bahru Bakery" juga mengandung spasi tapi bukan untuk ditumpuk.
  const renderLabel = (l: string) => {
    if (!stackDates || !l) return l
    const sp = l.indexOf(' ')
    if (sp < 0) return l
    return (
      <span className="flex flex-col items-center" style={{ lineHeight: 1.15 }}>
        <span>{l.slice(0, sp)}</span>
        <span>{l.slice(sp + 1)}</span>
      </span>
    )
  }
  return (
    <div className="w-full h-full flex flex-col">
      <div className="flex-1 min-h-0 flex">
        <AxisTicks axis={left} side="left" />
        <div className="flex-1 relative" style={{ borderLeft: '1px solid #e2e8f0', borderBottom: '1px solid #e2e8f0' }}>
          {ticks.slice(1, -1).map((_, i) => (
            <div key={i} className="absolute left-0 right-0" style={{ top: `${((i + 1) / (ticks.length - 1)) * 100}%`, height: '1px', background: '#f1f3f5' }} />
          ))}
          <div className="absolute inset-0">{children}</div>
        </div>
        {right && <AxisTicks axis={right} side="right" />}
      </div>
      <div className="flex" style={{ marginTop: '0.6cqh' }}>
        <div style={{ width: Y_AXIS_W, flexShrink: 0 }} />
        <div className="flex-1 flex justify-between">
          {shown.map((l, i) => (
            // Slot = 1/30 lebar sumbu untuk bulan 30 hari — "Jul 01" (format
            // tanggal Day-Month/Month-Day) dulu terpotong jadi "J…". Labelnya
            // meluber rata dari tengah slotnya; sampleLabels mengosongkan slot
            // di antaranya, jadi tidak saling tindih.
            // Hanya saat label dijarangkan (>8); kategori bar yang rapat tetap
            // dipotong supaya nama pillar panjang tidak saling menimpa.
            labels.length > 8
              ? <span key={i} className="flex justify-center" style={{ flex: '1 1 0', minWidth: 0, whiteSpace: 'nowrap', overflow: 'visible', fontSize: xFont, fontWeight: 600, color: '#94a3b8', ...PJ }}>{renderLabel(l)}</span>
              : <span key={i} className="truncate" style={{ flex: 1, textAlign: 'center', fontSize: xFont, fontWeight: 600, color: '#94a3b8', ...PJ }}>{renderLabel(l)}</span>
          ))}
        </div>
        {right && <div style={{ width: Y_AXIS_W, flexShrink: 0 }} />}
      </div>
    </div>
  )
}

// Multi-line plot — each series maps against its OWN scale (dual-axis), so a
// large-magnitude metric and a small one both fill the plot height.
// Hovering anywhere over the plot reads out every series at that x position.
function MultiLine({ series, labels, valueLabels = 'none' }: { series: LineSeries[]; labels: string[]; valueLabels?: ValueLabels }) {
  const w = 100, h = 56
  const svgRef = useRef<SVGSVGElement>(null)
  const [hover, setHover] = useState<number | null>(null)
  const { tip, show, hide } = useChartTooltip()

  const len = Math.max(...series.map(s => s.data.length), 0)
  const xAt = (i: number) => (i / Math.max(len - 1, 1)) * w
  const yAt = (s: LineSeries, i: number) => {
    const span = (s.scale.max - s.scale.min) || 1
    return h - (((s.data[i] ?? 0) - s.scale.min) / span) * h
  }

  function onMove(e: React.MouseEvent<SVGSVGElement>) {
    const el = svgRef.current
    if (!el || !len) return
    const r = el.getBoundingClientRect()
    const i = Math.min(len - 1, Math.max(0, Math.round(((e.clientX - r.left) / r.width) * (len - 1))))
    setHover(i)
    show(e, labels[i], series.map(s => ({ label: s.name, value: fmtChartValue(s.data[i] ?? 0, s.pct), color: s.color })))
  }

  function onLeave() { setHover(null); hide() }

  // A 30-day line gets a label only where the x-axis shows one; denser than that
  // the numbers overlap into noise.
  const xShown = sampleLabels(labels)
  const labelAt = (i: number) => len <= 12 || xShown[i] !== ''

  return (
    <div className="relative w-full h-full">
      <svg ref={svgRef} viewBox={`0 0 ${w} ${h}`} className="w-full h-full" preserveAspectRatio="none"
        onMouseMove={onMove} onMouseLeave={onLeave}>
        {series.map(s => {
          const span = (s.scale.max - s.scale.min) || 1
          const pts = s.data.map((v, i) => [(i / Math.max(s.data.length - 1, 1)) * w, h - ((v - s.scale.min) / span) * h])
          return (
            <polyline key={s.name} points={pts.map(p => p.join(',')).join(' ')} fill="none" stroke={s.color}
              strokeWidth={2.4} vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
          )
        })}
        {hover !== null && (
          <g pointerEvents="none">
            <line x1={xAt(hover)} x2={xAt(hover)} y1={0} y2={h} stroke="#cbd5e1" strokeWidth={1}
              strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
            {series.map(s => (
              // r is in viewBox units on a non-uniformly scaled axis, so an <ellipse>
              // with matched rx/ry would still skew — a small circle reads fine here.
              <circle key={s.name} cx={xAt(hover)} cy={yAt(s, hover)} r={1.1} fill="#fff"
                stroke={s.color} strokeWidth={2} vectorEffect="non-scaling-stroke" />
            ))}
          </g>
        )}
      </svg>
      {valueLabels !== 'none' && series.map(s => s.data.map((v, i) => labelAt(i) && (
        <span key={`${s.name}-${i}`} style={{
          ...VALUE_LABEL_STYLE, color: s.color,
          left: `${(xAt(i) / w) * 100}%`, top: `${(yAt(s, i) / h) * 100}%`,
          transform: `translate(${i === 0 ? '0' : i === len - 1 ? '-100%' : '-50%'}, -130%)`,
        }}>{fmtChartValue(v, s.pct, valueLabels)}</span>
      )))}
      <ChartTooltip tip={tip} />
    </div>
  )
}

// Bars are drawn as a fraction of the shared value axis (scale.max), so every
// series reads in the same true units from a zero baseline.
function GroupedBars({ labels, series, orientation, valueLabels = 'none' }: { labels: string[]; series: BarSeries[]; orientation: 'vertical' | 'horizontal'; valueLabels?: ValueLabels }) {
  const w = 100, h = 56, gGap = 3
  const groups = labels.length
  const n = Math.max(series.length, 1)
  const bGap = 0.6
  const frac = (s: BarSeries, gi: number) => Math.max(0, Math.min(1, (s.data[gi] ?? 0) / (s.scale.max || 1)))
  const { tip, show, hide } = useChartTooltip()

  // Bars are thin slivers on a 100×56 viewBox, so each one carries its own hover
  // rather than trying to hit-test a shared band.
  const hoverProps = (s: BarSeries, gi: number) => ({
    className: 'cursor-pointer',
    onMouseEnter: (e: React.MouseEvent) => show(e, labels[gi], [{ label: s.name, value: fmtChartValue(s.data[gi] ?? 0, s.pct), color: s.color }]),
    onMouseMove:  (e: React.MouseEvent) => show(e, labels[gi], [{ label: s.name, value: fmtChartValue(s.data[gi] ?? 0, s.pct), color: s.color }]),
    onMouseLeave: hide,
  })

  if (orientation === 'horizontal') {
    const gH = (h - gGap * (groups - 1)) / groups
    const bh = (gH - bGap * (n - 1)) / n
    return (
      <div className="relative w-full h-full">
        <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-full" preserveAspectRatio="none">
          {labels.map((_, gi) => series.map((s, si) => (
            <rect key={`${gi}-${si}`} x={0} y={gi * (gH + gGap) + si * (bh + bGap)} width={frac(s, gi) * w} height={bh} rx={0.6} fill={s.color}
              {...hoverProps(s, gi)} />
          )))}
        </svg>
        {valueLabels !== 'none' && labels.map((_, gi) => series.map((s, si) => (
          <span key={`v${gi}-${si}`} style={{
            ...VALUE_LABEL_STYLE, color: '#475569',
            left: `${frac(s, gi) * 100}%`, top: `${((gi * (gH + gGap) + si * (bh + bGap) + bh / 2) / h) * 100}%`,
            transform: 'translate(0.4cqw, -50%)',
          }}>{fmtChartValue(s.data[gi] ?? 0, s.pct, valueLabels)}</span>
        )))}
        <ChartTooltip tip={tip} />
      </div>
    )
  }
  const gW = (w - gGap * (groups - 1)) / groups
  const bw = (gW - bGap * (n - 1)) / n
  return (
    <div className="relative w-full h-full">
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-full" preserveAspectRatio="none">
        {labels.map((_, gi) => series.map((s, si) => {
          const bh = frac(s, gi) * h
          return <rect key={`${gi}-${si}`} x={gi * (gW + gGap) + si * (bw + bGap)} y={h - bh} width={bw} height={bh} rx={0.6} fill={s.color}
            {...hoverProps(s, gi)} />
        }))}
      </svg>
      {valueLabels !== 'none' && labels.map((_, gi) => series.map((s, si) => (
        <span key={`v${gi}-${si}`} style={{
          ...VALUE_LABEL_STYLE, color: '#475569',
          left: `${((gi * (gW + gGap) + si * (bw + bGap) + bw / 2) / w) * 100}%`,
          top: `${(1 - frac(s, gi)) * 100}%`,
          transform: 'translate(-50%, -125%)',
        }}>{fmtChartValue(s.data[gi] ?? 0, s.pct, valueLabels)}</span>
      )))}
      <ChartTooltip tip={tip} />
    </div>
  )
}

// stable 0..1 from a string
function whash(s: string): number {
  let x = 0
  for (let i = 0; i < s.length; i++) x = (x * 31 + s.charCodeAt(i)) >>> 0
  return (x % 1000) / 1000
}

// Word cloud — real words (l2_gold.post_wordcloud) packed by d3-cloud (glyph-level
// collision, Wordle structure), colored by the source post's dominant sentiment
// (positive=green, neutral=slate, negative=red). The layout runs in an effect
// (d3-cloud needs a browser canvas); the same function backs the PPTX export, so
// preview and export match.
function WordCloud({ words }: { words: CloudWordData[] }) {
  const [placed, setPlaced] = useState<PlacedWord[]>([])
  const sig = words.map(w => `${w.word}:${w.frequency}:${w.sentiment}`).join('|')
  useEffect(() => {
    setPlaced(computeWordCloud(words))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig])

  const { tip, show, hide } = useChartTooltip()
  // The layout keeps the word + sentiment but not the count, so read it back here.
  const freqOf = new Map(words.map(w => [w.word, w.frequency]))

  return (
    <>
      <svg viewBox={`0 0 ${WC_W} ${WC_H}`} preserveAspectRatio="xMidYMid meet" className="w-full h-full" style={{ display: 'block' }}>
        {placed.map(p => {
          const pal = SENTIMENT_PALETTES[p.sentiment]
          const color = pal[Math.floor(whash(p.word + 'c') * pal.length)]
          const lines = [
            { label: 'Mentions', value: formatTipValue(freqOf.get(p.word) ?? 0), color },
            { label: 'Sentiment', value: p.sentiment },
          ]
          return (
            <text
              key={p.word}
              textAnchor="middle"
              transform={`translate(${p.x.toFixed(2)},${p.y.toFixed(2)})${p.rotate ? ` rotate(${p.rotate})` : ''}`}
              fontSize={p.fontSize}
              fontWeight={p.weight}
              fontFamily={WC_FONT}
              fill={color}
              className="cursor-pointer"
              onMouseEnter={e => show(e, p.word, lines)}
              onMouseMove={e => show(e, p.word, lines)}
              onMouseLeave={hide}
            >
              {p.word}
            </text>
          )
        })}
      </svg>
      <ChartTooltip tip={tip} />
    </>
  )
}

// Empty state — shown when the brand+period has no real data (never dummy).
function NoData({ label }: { label: string }) {
  return (
    <div className="w-full h-full flex flex-col items-center justify-center text-center" style={{ color: '#b6bcc4' }}>
      <span className="material-symbols-outlined" style={{ fontSize: '2.8cqw' }}>data_usage</span>
      <span style={{ fontSize: '1.15cqw', fontWeight: 600, marginTop: '0.5cqh', ...PJ }}>{label}</span>
    </div>
  )
}

function RenderChart({ config, colors, channel }: { config: ChartConfig; colors: CoverColors; channel: string }) {
  const chartCtx = useReportChart()
  const noDataLabel = chartCtx === null ? 'Loading…' : 'No data for this period'

  // Word cloud — real words scoped to brand+period, colored by post sentiment.
  if (config.chartType === 'wordcloud') {
    const words = cloudWordsFrom(chartCtx, channel, config.sentiment)
    if (!words.length) return <NoData label={noDataLabel} />
    return <WordCloud words={words} />
  }

  if (config.chartType === 'bar') {
    // Small multiples: one mini bar chart per metric (category members on X, its
    // own real value axis) — so mixed-magnitude metrics each read in true units.
    // In period-comparison mode a metric's two months share one mini chart (and one
    // axis), giving a previous/current pair of bars per category member.
    const { labels, series } = resolveBarData(config, chartCtx, channel, colors)
    if (!series.length) return <NoData label={noDataLabel} />
    const groups = groupBarSeries(series)
    return (
      <div className="w-full h-full flex" style={{ gap: '2cqw' }}>
        {groups.map(g => (
          <div key={g.title} className="flex-1 min-w-0 flex flex-col">
            <div className="truncate" style={{ fontSize: '1.05cqw', fontWeight: 700, color: '#64748b', textAlign: 'center', marginBottom: '0.8cqh', ...PJ }}>{g.title}</div>
            {g.series.length > 1 && (
              <div className="flex flex-wrap justify-center" style={{ gap: '0.4cqh 1.2cqw', marginBottom: '0.6cqh' }}>
                {g.series.map(s => (
                  <div key={s.name} className="flex items-center" style={{ gap: '0.4cqw' }}>
                    <span style={{ width: '1cqw', height: '1cqw', borderRadius: '999px', background: s.color }} />
                    <span style={{ fontSize: '0.95cqw', fontWeight: 600, color: '#94a3b8', ...PJ }}>{s.name}</span>
                  </div>
                ))}
              </div>
            )}
            <div className="flex-1 min-h-0">
              <ChartFrame labels={labels} left={{ scale: g.series[0].scale, color: '#b6bcc4', pct: g.series[0].pct }} horizontal={config.barOrientation === 'horizontal'}>
                <GroupedBars labels={labels} series={g.series} orientation={config.barOrientation ?? 'vertical'} valueLabels={config.valueLabels} />
              </ChartFrame>
            </div>
          </div>
        ))}
      </div>
    )
  }

  const { labels, series } = resolveLineData(config, chartCtx, channel, colors)
  if (!series.length) return <NoData label={noDataLabel} />
  const left = series[0]
  const right = series.length === 2 ? series[1] : undefined   // dual-axis for a plain 2-metric line
  return (
    <div className="w-full h-full flex flex-col">
      <ChartLegend series={series} />
      <div className="flex-1 min-h-0">
        <ChartFrame
          labels={labels}
          left={{ scale: left.scale, color: left.color, pct: left.pct }}
          right={right ? { scale: right.scale, color: right.color, pct: right.pct } : undefined}
          dateTicks={(config.dimension ?? 'daymonth') === 'daymonth' ? config.dateTicks : undefined}
          stackDates={(config.dimension ?? 'daymonth') === 'daymonth' && stacksDateLabel(config.dateFormat)}
        >
          <MultiLine series={series} labels={labels} valueLabels={config.valueLabels} />
        </ChartFrame>
      </div>
    </div>
  )
}

// Chart card subtitle — resolves org custom-metric ids to their labels (from context).
function ChartSummaryText({ config }: { config: ChartConfig }) {
  const ctx = useReportChart()
  const labelOf = (id: string) => ctx?.customMetrics?.find(c => c.id === id)?.label
  return <>{chartSummary(config, labelOf)}</>
}

export function ChartBlock({
  config, colors, channel = 'instagram', editable, onConfigure, placeholderLabel = 'Main chart area',
}: {
  config: ChartConfig | null
  colors: CoverColors
  channel?: string
  editable: boolean
  onConfigure?: () => void
  placeholderLabel?: string
}) {
  if (!config) return <Placeholder icon="bar_chart" label={placeholderLabel} editable={editable} onClick={onConfigure} />
  return (
    <Card style={{ padding: '2cqh 1.8cqw', display: 'flex', flexDirection: 'column', gap: '1.4cqh' }}>
      <CardLabel icon={chartIcon(config)} accent={colors.primary} onEdit={editable ? onConfigure : undefined}><ChartSummaryText config={config} /></CardLabel>
      <div className="flex-1 min-h-0"><RenderChart config={config} colors={colors} channel={channel} /></div>
    </Card>
  )
}
