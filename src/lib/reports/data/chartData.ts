// Chart configuration data + real-data resolvers, mirrored 1:1 from report_2's
// ChartSelectionModal / SmartChartBlock so the metric-selection flow matches exactly.
import { fmtPct } from '@/lib/reports/data/format'
import { CoverColors, distinctSeriesColors } from '../cover/colors'
import { trackerLineData } from './monthlyTracker'
import {
  AxisScale, ReportChartMetrics, niceScale, chartSeriesFor, dimensionLabelsFor,
  barCategoryFor, barScale, sentimentSeriesFor, SentimentKey,
} from './chartTypes'

export type ChartCategory = 'line' | 'bar' | 'wordcloud'
export type LineDimension = 'daymonth' | 'last3months' | 'days' | 'monthly'
export type BarOrientation = 'vertical' | 'horizontal'

export interface ChartConfig {
  chartType: ChartCategory
  // line
  dimension?: LineDimension
  metrics?: string[]
  /** dimensi 'monthly' — bulan mulai (YYYY-MM); kosong = Januari tahun report. */
  fromMonth?: string
  // bar
  barOrientation?: BarOrientation
  barCategory?: string
  barMetrics?: string[]
  /** 'content_pillars' only — put previous vs current month side by side per pillar. */
  barCompare?: 'period'
  competitorIds?: string[]  // 'competitors' bar category only — chosen competitors (undefined = all)
  // wordcloud
  sentiment?: string
  /** Label angka di tiap titik/bar (line & bar). Kosong = 'none'. */
  valueLabels?: ValueLabels
  /** Dimensi 'daymonth' — format tanggal sumbu-X (Post-UAT brief, Daily Chart).
   *  Kosong = 'day' (hanya tanggal, perilaku lama). */
  dateFormat?: DateFormat
  /** Dimensi 'daymonth' — kerapatan label tanggal sumbu-X.
   *  Kosong = 'default' (penjarangan ~8 label, perilaku lama). */
  dateTicks?: DateTicks
  /** 'content_pillars' — pilar yang ditampilkan (nama pilar). Kosong = semua. */
  barPillars?: string[]
}

/** Format tanggal sumbu-X chart harian: "5", "05 Sep", atau "Sep 05". */
export type DateFormat = 'day' | 'day_month' | 'month_day'
export const DATE_FORMAT_OPTIONS: { id: DateFormat; label: string; sample: string }[] = [
  { id: 'day', label: 'Day only', sample: '5' },
  { id: 'day_month', label: 'Day-Month', sample: '05 Sep' },
  { id: 'month_day', label: 'Month-Day', sample: 'Sep 05' },
]

/**
 * Berapa RAPAT label tanggal muncul di sumbu-X — pilihan terpisah dari
 * DateFormat, yang hanya mengatur TULISAN tiap label.
 *
 *   'default'  penjarangan lama: ~8 label, apa pun panjang bulannya (1 6 11 …).
 *   'daily'    tiap tanggal dapat label: 1 2 3 … 30/31.
 *   'weekly'   tanggal 1, kelipatan 7, lalu tanggal terakhir: 1 7 14 21 28 30/31.
 *
 * Dihitung dari INDEKS titik, bukan dari tulisan labelnya, supaya tetap benar
 * saat formatnya "05 Sep" atau "Sep 05".
 */
export type DateTicks = 'default' | 'daily' | 'weekly'
export const DATE_TICKS_OPTIONS: { id: DateTicks; label: string; sample: string }[] = [
  { id: 'default', label: 'Default', sample: '1 6 11 … 31' },
  { id: 'daily', label: 'Daily', sample: '1 2 3 … 31' },
  { id: 'weekly', label: 'Weekly', sample: '1 7 14 21 28' },
]

/**
 * Indeks mana yang diberi label. `len` = jumlah titik (hari dalam periode).
 *   default → ~8 label merata, selalu termasuk titik pertama & terakhir
 *   daily   → semua
 *   weekly  → titik pertama, tiap tanggal kelipatan 7, dan titik terakhir
 */
export function dateTickIndexes(len: number, ticks: DateTicks | undefined): Set<number> {
  const all = () => new Set(Array.from({ length: len }, (_, i) => i))
  if (len <= 0) return new Set()
  if (ticks === 'daily') return all()
  if (ticks === 'weekly') {
    const keep = new Set<number>([0, len - 1])
    // i adalah indeks 0-based, jadi tanggalnya i + 1.
    for (let i = 0; i < len; i++) if ((i + 1) % 7 === 0) keep.add(i)
    return keep
  }
  if (len <= 8) return all()
  const step = Math.ceil(len / 7)
  const keep = new Set<number>([len - 1])
  for (let i = 0; i < len; i += step) keep.add(i)
  return keep
}
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/**
 * Format yang labelnya terdiri dari dua bagian (tanggal + bulan), jadi di sumbu-X
 * ditumpuk dua baris supaya sebulan penuh tetap terbaca:
 *
 *     01  02  03  …        bukan    01 Nov  02 Nov  03 Nov  …
 *     Nov Nov Nov                   (mendatar, tidak muat sebulan penuh)
 */
export const stacksDateLabel = (fmt: DateFormat | undefined): boolean =>
  fmt === 'day_month' || fmt === 'month_day'

/** Label hari ('1'…'N') diubah ke format pilihan; bulan dari meta report. */
export function formatDayLabels(dayLabels: string[], month: number, fmt: DateFormat | undefined): string[] {
  if (!fmt || fmt === 'day') return dayLabels
  const mo = MONTH_SHORT[(month - 1 + 12) % 12]
  return dayLabels.map(d => {
    const dd = d.padStart(2, '0')
    return fmt === 'day_month' ? `${dd} ${mo}` : `${mo} ${dd}`
  })
}

/**
 * Label nilai di chart (deck revisi Dashboard, slide 15) — berlaku di semua chart
 * line & bar, preview maupun PPTX: tanpa angka, angka penuh "1,234", atau
 * dibulatkan "1.2K". Metrik persen selalu "#.##%" di mode mana pun.
 */
export type ValueLabels = 'none' | 'absolute' | 'rounded'
export const VALUE_LABEL_OPTIONS: { id: ValueLabels; label: string; sample: string }[] = [
  { id: 'none', label: 'No Value', sample: '—' },
  { id: 'absolute', label: 'Absolute Value', sample: '1,234' },
  { id: 'rounded', label: 'Rounded Value', sample: '1.2K' },
]

/** Metrik chart yang nilainya persen (sudah ×100) — ditulis "#.##%". */
const PCT_METRIC_IDS = new Set(['followers_growth_pct', 'er_reach', 'avg_er_pct', 'er_followers', 'avg_er_followers', 'er'])
export const isPctMetric = (id: string) => PCT_METRIC_IDS.has(id)

const roundedNum = (n: number): string => {
  const a = Math.abs(n)
  const r = (v: number, s: string) => (Math.round(v * 10) / 10).toFixed(1).replace(/\.0$/, '') + s
  if (a >= 1_000_000_000) return r(n / 1_000_000_000, 'B')
  if (a >= 1_000_000) return r(n / 1_000_000, 'M')
  if (a >= 1_000) return r(n / 1_000, 'K')
  return String(Math.round(n * 10) / 10)
}

/**
 * Satu formatter untuk angka chart: tooltip ('tip'), dan label nilai
 * ('absolute' / 'rounded'). Persen selalu dua desimal; angka biasa di tooltip
 * dipisah ribuan dengan paling banyak dua desimal (rata-rata per post).
 */
export function fmtChartValue(v: number, pct: boolean | undefined, mode: 'tip' | 'absolute' | 'rounded' = 'tip'): string {
  if (!Number.isFinite(v)) return '—'
  if (pct) return fmtPct(v)
  if (mode === 'rounded') return roundedNum(v)
  if (mode === 'absolute') return Math.round(v).toLocaleString('en-US')
  return v.toLocaleString('en-US', { maximumFractionDigits: 2 })
}

/** Format code Excel untuk data label PPTX — padanan fmtChartValue. */
export function pptxValueFormat(pct: boolean | undefined, mode: ValueLabels): string {
  if (pct) return '0.00"%"'
  if (mode === 'rounded') return '[>=1000000]0.0,,"M";[>=1000]0.0,"K";0'
  return '#,##0'
}

export const MAX_LINE_METRICS = 2

export const LINE_DIMENSIONS = [
  { id: 'daymonth', label: 'Day Month', icon: 'calendar_month', desc: 'Daily trends (1 Jun, 2 Jun, etc.)' },
  { id: 'last3months', label: 'Last 3 Months', icon: 'schedule', desc: 'Recent 3-month comparison' },
  { id: 'days', label: 'Daily', icon: 'show_chart', desc: 'Day of week analysis (Sun, Mon, etc.)' },
  { id: 'monthly', label: 'Monthly', icon: 'date_range', desc: 'Month by month, Jan → report month' },
] as const

export const LINE_METRICS = [
  { id: 'followers', label: 'Followers', icon: 'group' },
  { id: 'profile_views', label: 'Profile Views', icon: 'visibility' },
  { id: 'profile_reach', label: 'Profile Reach', icon: 'trending_up' },
  { id: 'net_followers_growth', label: 'Net Followers Growth', icon: 'trending_up' },
  { id: 'engagements', label: 'Engagements', icon: 'favorite' },
  { id: 'likes', label: 'Likes', icon: 'favorite' },
  { id: 'comments', label: 'Comments', icon: 'chat_bubble' },
  { id: 'shares', label: 'Shares', icon: 'share' },
  { id: 'sentiments', label: 'Sentiments (Neg, Neu, Pos)', icon: 'bubble_chart' },
] as const

export const BAR_CATEGORIES = [
  {
    id: 'daily_performance', label: 'Daily Performance', desc: 'Daily metrics breakdown',
    metrics: [
      { id: 'profile_views', label: 'Profile Views' },
      { id: 'engagement', label: 'Engagement' },
      { id: 'followers', label: 'Followers' },
      { id: 'net_followers_growth', label: 'Net Followers Growth' },
    ],
  },
  {
    // Mirrors the KPI catalog (lib/kpi/types KPI_METRICS) so a KPI Overview's
    // deep-dive chart offers the same metrics its cards measure. 'er_reach' is the
    // mean of per-post ER (unchanged id, so saved slides keep their series) — the
    // pooled ΣEng/ΣReach is 'er_reach_pooled'.
    id: 'last3months_performance', label: 'Last 3 Months Performance', desc: 'Quarterly comparison',
    metrics: [
      { id: 'followers', label: 'Followers' },
      { id: 'net_followers_growth', label: 'Followers Growth' },
      { id: 'followers_growth_pct', label: 'Followers Growth (%)' },
      { id: 'er_reach_pooled', label: 'ER Reach (%)' },
      { id: 'er_reach', label: 'Avg. ER Reach per Post (%)' },
      { id: 'er_views_pooled', label: 'ER Views (%)' },
      { id: 'avg_er_views', label: 'Avg. ER Views per Post (%)' },
      { id: 'engagements', label: 'Engagements' },
      { id: 'avg_engagements', label: 'Avg. Engagement per Post' },
      { id: 'total_reach', label: 'Total Reach' },
      { id: 'avg_reach', label: 'Avg. Reach per Post' },
      { id: 'views', label: 'Views' },
      { id: 'avg_views', label: 'Avg. Views per Post' },
      { id: 'likes', label: 'Likes' },
      { id: 'avg_likes', label: 'Avg. Likes per Post' },
      { id: 'comments', label: 'Comments' },
      { id: 'avg_comments', label: 'Avg. Comments per Post' },
      { id: 'shares', label: 'Shares' },
      { id: 'avg_shares', label: 'Avg. Shares per Post' },
      { id: 'saves', label: 'Saves' },
      { id: 'avg_saves', label: 'Avg. Saves per Post' },
      { id: 'post_count', label: 'Post Count' },
      { id: 'new_followers', label: 'New Followers' },
      { id: 'profile_views', label: 'Profile Visits' },
      { id: 'profile_reach', label: 'Profile Reach' },
    ],
  },
  {
    id: 'content_pillars', label: 'Content Pillars Comparison', desc: 'Compare content categories',
    metrics: [
      { id: 'number_of_posts', label: 'Number of Posts' },
      { id: 'avg_er_pct', label: 'Avg ER%' },
      { id: 'avg_reach', label: 'Avg Reach' },
      { id: 'engagement', label: 'Engagement' },
      { id: 'avg_engagements', label: 'Avg Engagements' },
    ],
  },
  {
    // Public metrics only — a competitor is measured by scraping its public surface,
    // so reach-based metrics can never appear here. The three channels also publish
    // different things (Instagram no shares/saves, Facebook no comments/views, only
    // TikTok publishes all of them); a metric a channel omits is simply absent from
    // the entity's map, so its bar is dropped rather than drawn at zero.
    id: 'competitors', label: 'Competitors Comparison', desc: 'Compare with competitors',
    metrics: [
      { id: 'followers', label: 'Followers' },
      { id: 'followers_growth', label: 'Followers Growth' },
      { id: 'followers_growth_pct', label: 'Followers Growth (%)' },
      { id: 'post_count', label: 'Post Count' },
      { id: 'likes', label: 'Likes' },
      { id: 'comments', label: 'Comments' },
      { id: 'shares', label: 'Shares' },
      { id: 'views', label: 'Views' },
      { id: 'saves', label: 'Saves' },
      { id: 'engagements', label: 'Engagements' },
      { id: 'avg_engagements', label: 'Avg Engagements' },
      { id: 'avg_likes', label: 'Avg Likes' },
      { id: 'avg_comments', label: 'Avg Comments' },
      { id: 'avg_shares', label: 'Avg Shares' },
      { id: 'avg_views', label: 'Avg Views' },
      { id: 'avg_saves', label: 'Avg Saves' },
      { id: 'er_followers', label: 'ER Followers (%)' },
      { id: 'avg_er_followers', label: 'Avg ER Followers / Post (%)' },
      { id: 'views_per_follower', label: 'Views / Follower' },
    ],
  },
] as const

export const WORDCLOUD_SENTIMENTS = [
  { id: 'all', label: 'All', desc: 'All sentiments combined' },
  { id: 'positive', label: 'Positive', desc: 'Positive sentiment words' },
  { id: 'negative', label: 'Negative', desc: 'Negative sentiment words' },
  { id: 'neutral', label: 'Neutral', desc: 'Neutral sentiment words' },
] as const

// id → display label across every metric source
export const METRIC_LABELS: Record<string, string> = (() => {
  const m: Record<string, string> = { sentiments: 'Sentiments' }
  LINE_METRICS.forEach(x => (m[x.id] = x.label))
  BAR_CATEGORIES.forEach(c => c.metrics.forEach(x => (m[x.id] = x.label)))
  return m
})()

/**
 * Bar metric label as its OWN category names it. METRIC_LABELS is one flat map,
 * so an id shared by several categories ('avg_reach', 'likes', …) carries
 * whichever label was registered last — wrong for every other category.
 */
export const barMetricLabel = (cat: string | undefined, id: string): string | undefined =>
  BAR_CATEGORIES.find(c => c.id === cat)?.metrics.find(x => x.id === id)?.label ?? METRIC_LABELS[id]

/* ── axis labels (real labels; used as placeholders only while ctx is null) ────── */

const monthShort = (offset: number) => {
  const d = new Date()
  d.setMonth(d.getMonth() + offset)
  return d.toLocaleString('en', { month: 'short' })
}

export function dimensionLabels(dim?: LineDimension): string[] {
  switch (dim) {
    case 'days': return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
    case 'monthly': return [monthShort(-2), monthShort(-1), monthShort(0)]
    case 'last3months': return [monthShort(-2), monthShort(-1), monthShort(0)]
    case 'daymonth':
    default: {
      const mo = monthShort(0)
      return [1, 6, 11, 16, 21, 26].map(d => `${d} ${mo}`)
    }
  }
}

export function barCategoryLabels(cat?: string): string[] {
  switch (cat) {
    case 'daily_performance': return ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
    case 'last3months_performance': return [monthShort(-2), monthShort(-1), monthShort(0)]
    case 'content_pillars': return ['Educational', 'Promotional', 'Entertainment', 'UGC']
    case 'competitors': return ['Brand', 'Comp A', 'Comp B', 'Comp C']
    default: return ['A', 'B', 'C', 'D']
  }
}

export interface Series {
  name: string; color: string; data: number[]
  /** Nilainya persen → tooltip, sumbu, dan label ditulis "#.##%". */
  pct?: boolean
}

const SENTIMENT_COLORS: Record<string, string> = { Negative: '#ef4444', Neutral: '#94a3b8', Positive: '#22c55e' }

// Persen = metrik katalog yang persen, atau custom metric org berformat 'percent'.
const isPctSeries = (ctx: ReportChartMetrics | null, id: string) =>
  isPctMetric(id) || ctx?.customMetrics?.find(c => c.id === id)?.format === 'percent'

/* ── real line data (shared by preview + PPTX export) ────────────────────────── */

// A line series carrying its own value-axis scale, so two metrics of very
// different magnitude each get a readable axis (dual-axis: left = series[0],
// right = series[1]).
export interface LineSeries extends Series { scale: AxisScale }

/**
 * Resolve the line chart's series against REAL report data ONLY (no dummy). A
 * metric with no data for the brand+period is omitted; `sentiments` has no
 * pipeline so it returns nothing. Shared by the on-screen chart and the PPTX
 * exporter, so both show real data or an empty state — never fabricated series.
 */
export function resolveLineData(
  config: ChartConfig, ctx: ReportChartMetrics | null, channel: string, colors: CoverColors,
): { labels: string[]; series: LineSeries[] } {
  const dim = config.dimension ?? 'daymonth'
  // Monthly (slide Monthly Tracker): deret per bulan mulai dari bulan pilihan slide.
  // Sentimen & custom metric belum punya deret bulanan, jadi tidak ikut.
  if (dim === 'monthly') {
    const ids = (config.metrics ?? []).filter(id => id !== 'sentiments')
    const m = trackerLineData(ctx?.monthly, channel, config.fromMonth, ids)
    const palette = distinctSeriesColors([colors.primary, colors.accent, colors.secondary], Math.max(ids.length, 1))
    return {
      labels: m.labels.length ? m.labels : dimensionLabels(dim),
      series: m.series.map(s => ({ name: METRIC_LABELS[s.id] ?? s.id, color: palette[ids.indexOf(s.id)], data: s.data, scale: niceScale(s.data), pct: isPctMetric(s.id) })),
    }
  }
  const rawLabels = ctx ? dimensionLabelsFor(dim, ctx.meta) : dimensionLabels(dim)
  const labels = ctx && dim === 'daymonth' ? formatDayLabels(rawLabels, ctx.meta.month, config.dateFormat) : rawLabels

  // Sentiments → 3 real daily-count series (Negative / Neutral / Positive) from
  // l2_gold.comment_sentiment_daily, sharing one value axis (comparable counts).
  if (config.metrics?.includes('sentiments')) {
    const defs: { key: SentimentKey; name: string }[] = [
      { key: 'negative', name: 'Negative' },
      { key: 'neutral', name: 'Neutral' },
      { key: 'positive', name: 'Positive' },
    ]
    const raw = defs
      .map(d => ({ d, data: sentimentSeriesFor(ctx, channel, d.key, dim) }))
      .filter((x): x is { d: { key: SentimentKey; name: string }; data: number[] } => !!x.data && x.data.length > 0)
    if (!raw.length) return { labels, series: [] }
    const scale = niceScale(raw.flatMap(x => x.data))
    return { labels, series: raw.map(x => ({ name: x.d.name, color: SENTIMENT_COLORS[x.d.name], data: x.data, scale })) }
  }

  // Brand palette, but forced apart: a logo-extracted primary/accent pair is often
  // two shades of the same hue, which would draw both lines in what looks like one
  // color. Sized to the metric count so no series ever wraps onto another's color.
  const ids = config.metrics ?? []
  const palette = distinctSeriesColors([colors.primary, colors.accent, colors.secondary], Math.max(ids.length, 1))
  const customLabel = (id: string) => ctx?.customMetrics?.find(c => c.id === id)?.label
  const series: LineSeries[] = []
  ids.forEach((id, idx) => {
    const data = chartSeriesFor(ctx, channel, id, dim)
    if (data && data.length) {
      series.push({ name: METRIC_LABELS[id] ?? customLabel(id) ?? id, color: palette[idx], data, scale: niceScale(data), pct: isPctSeries(ctx, id) })
    }
  })
  return { labels, series }
}

/* ── real bar data (shared by preview + PPTX export) ─────────────────────────── */

// A bar series carrying the value-axis scale it should be plotted against.
// `group` ties several series into ONE mini chart (period comparison: the previous
// and current month of the same metric). Absent = the series is its own mini chart.
export interface BarSeries extends Series { scale: AxisScale; group?: string }

/** Bar series grouped into mini charts — series sharing a `group` render together. */
export function groupBarSeries(series: BarSeries[]): { title: string; series: BarSeries[] }[] {
  const out: { title: string; series: BarSeries[] }[] = []
  for (const s of series) {
    const title = s.group ?? s.name
    const bucket = out.find(g => g.title === title)
    if (bucket) bucket.series.push(s)
    else out.push({ title, series: [s] })
  }
  return out
}

// The previous period reads as a muted bar next to the metric's own color, the
// convention for "same metric, earlier window".
const PREV_PERIOD_COLOR = '#c3cbd6'

/**
 * Sisakan pilar yang dipilih (Post-UAT brief, Pillar Selection — tidak semua pilar
 * ingin ditampilkan tiap bulan). Pilihan disimpan sebagai NAMA pilar; pilar yang
 * tidak ada di bulan ini diabaikan. Kalau tidak ada satu pun yang cocok, semua
 * pilar tetap tampil — chart kosong tanpa penjelasan lebih membingungkan.
 */
function pickPillars(data: ReturnType<typeof barCategoryFor>, pillars: string[] | undefined): ReturnType<typeof barCategoryFor> {
  if (!data || !pillars?.length) return data
  const keep = data.labels.map((l, i) => (pillars.includes(l) ? i : -1)).filter(i => i >= 0)
  if (!keep.length) return data
  const sub = (rec: Partial<Record<string, number[]>>) =>
    Object.fromEntries(Object.entries(rec).map(([k, v]) => [k, v && keep.map(i => v[i])]))
  return {
    ...data, labels: keep.map(i => data.labels[i]), metrics: sub(data.metrics),
    ...(data.metricsPrev ? { metricsPrev: sub(data.metricsPrev) } : {}),
  }
}

/**
 * Resolve a bar chart against REAL report data only (no dummy) — a metric with no
 * data yields no series → empty state. Rendered as SMALL MULTIPLES: each metric becomes its own mini bar
 * chart over the category members (`labels` = days / months / pillars), each with
 * its OWN real value axis (from a zero baseline) — so metrics of very different
 * magnitude each read clearly in true units. `content_pillars` labels come from
 * the data (real per-brand pillar names).
 */
export function resolveBarData(
  config: ChartConfig, ctx: ReportChartMetrics | null, channel: string, colors: CoverColors,
): { labels: string[]; series: BarSeries[] } {
  const cat = config.barCategory
  const ids = config.barMetrics ?? []
  const customLabel = (id: string) => ctx?.customMetrics?.find(c => c.id === id)?.label
  const paletteBar = [colors.primary, colors.accent, colors.secondary, '#d96d6d']

  // Competitors category: entity-based (Brand + chosen competitors), assembled here
  // so the selection (config.competitorIds) can change without refetching. Each
  // metric becomes a bar series with one value per entity. Real data only.
  if (cat === 'competitors') {
    const sec = ctx?.competitors?.[channel as keyof NonNullable<typeof ctx.competitors>]
    if (!sec) return { labels: barCategoryLabels('competitors'), series: [] }
    const sel = config.competitorIds
    const chosen = sel ? sec.competitors.filter(c => sel.includes(c.id)) : sec.competitors
    const entities = [sec.brand, ...chosen]
    const labels = entities.map(e => e.label)
    const series: BarSeries[] = []
    ids.forEach((id, idx) => {
      const data = entities.map(e => e.metrics[id] ?? 0)
      if (data.some(v => Number.isFinite(v) && v !== 0)) {
        series.push({ name: barMetricLabel(cat, id) ?? customLabel(id) ?? id, color: paletteBar[idx % paletteBar.length], data, scale: barScale(data), pct: isPctSeries(ctx, id) })
      }
    })
    return { labels, series }
  }

  const catData = pickPillars(barCategoryFor(ctx, channel, cat), cat === 'content_pillars' ? config.barPillars : undefined)
  const labels = catData?.labels.length ? catData.labels : barCategoryLabels(cat)
  const n = labels.length
  const palette = [colors.primary, colors.accent, colors.secondary, '#d96d6d']

  // Period comparison (content pillars): each metric becomes ONE mini chart holding
  // two bars per pillar — previous month, then the report month — on a shared axis,
  // so the deck reads both "pillar vs pillar" and "month over month" at once.
  if (config.barCompare === 'period' && catData?.metricsPrev) {
    const months = ctx ? ctx.meta.monthLabels : dimensionLabels('last3months')
    const prevLabel = months[months.length - 2] ?? 'Previous'
    const currLabel = months[months.length - 1] ?? 'Current'
    const series: BarSeries[] = []
    ids.forEach((id, idx) => {
      const curr = catData.metrics?.[id]
      const prev = catData.metricsPrev?.[id]
      // A metric that ran in only one of the two months still gets its pair — the
      // month without data reads as a zero bar rather than silently disappearing.
      if (curr?.length !== n && prev?.length !== n) return
      const zeros = new Array<number>(n).fill(0)
      const currData = curr?.length === n ? curr : zeros
      const prevData = prev?.length === n ? prev : zeros
      const title = barMetricLabel(cat, id) ?? customLabel(id) ?? id
      const scale = barScale([...currData, ...prevData])
      const pct = isPctSeries(ctx, id)
      series.push({ name: prevLabel, group: title, color: PREV_PERIOD_COLOR, data: prevData, scale, pct })
      series.push({ name: currLabel, group: title, color: palette[idx % palette.length], data: currData, scale, pct })
    })
    return { labels, series }
  }

  // Real data only — a metric/category with no data (e.g. competitors, or an empty
  // period) yields no series → the chart shows an empty state, never dummy bars.
  const series: BarSeries[] = []
  ids.forEach((id, idx) => {
    const real = catData?.metrics?.[id]
    if (real && real.length === n) {
      series.push({ name: barMetricLabel(cat, id) ?? customLabel(id) ?? id, color: palette[idx % palette.length], data: real, scale: barScale(real), pct: isPctSeries(ctx, id) })
    }
  })
  return { labels, series }
}

export type Sentiment = 'positive' | 'neutral' | 'negative'

// Sentiment → shade options (vary within a sentiment for variety). Word colors
// are resolved from real data now (see l2_gold.post_wordcloud + comment_sentiment_post).
export const SENTIMENT_PALETTES: Record<Sentiment, string[]> = {
  positive: ['#15803d', '#16a34a', '#22c55e'],
  neutral: ['#475569', '#64748b', '#94a3b8'],
  negative: ['#b91c1c', '#dc2626', '#ef4444'],
}

// `labelOf` resolves ids not in the static catalog (org custom metrics) to their label.
export function chartSummary(c: ChartConfig, labelOf?: (id: string) => string | undefined): string {
  const lbl = (m: string) => METRIC_LABELS[m] ?? labelOf?.(m) ?? m
  if (c.chartType === 'line') return (c.metrics ?? []).map(lbl).join(' · ')
  if (c.chartType === 'bar') {
    const metrics = (c.barMetrics ?? []).map(m => barMetricLabel(c.barCategory, m) ?? labelOf?.(m) ?? m).join(' · ')
    return c.barCompare === 'period' ? `${metrics} · vs previous month` : metrics
  }
  return `Word cloud${c.sentiment && c.sentiment !== 'all' ? ` · ${c.sentiment}` : ''}`
}

export function chartIcon(c: ChartConfig): string {
  return c.chartType === 'bar' ? 'bar_chart' : c.chartType === 'wordcloud' ? 'bubble_chart' : 'show_chart'
}
