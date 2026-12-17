'use client'

import { useEffect, useState } from 'react'
import {
  BAR_CATEGORIES, ChartConfig, DATE_FORMAT_OPTIONS, DATE_TICKS_OPTIONS, LINE_DIMENSIONS, type DateFormat,
  type DateTicks, LINE_METRICS, MAX_LINE_METRICS,
  WORDCLOUD_SENTIMENTS, VALUE_LABEL_OPTIONS, type BarOrientation, type ChartCategory, type LineDimension,
  type ValueLabels,
} from '@/lib/reports/data/chartData'
import type { CustomMetricDef } from '@/lib/reports/data/customMetrics'
import { listCustomMetrics } from '@/lib/reports/data/customMetricsApi'
import CustomMetricModal from './CustomMetricModal'
import { useT } from '@/lib/i18n/LanguageContext'

const PJ = { fontFamily: "'Plus Jakarta Sans', sans-serif" } as const

/**
 * Multi-step chart picker — replicates report_2's ChartSelectionModal exactly:
 *   Line  → dimension → metrics (max 2, sentiments exclusive)
 *   Bar   → orientation → category → metrics
 *   Cloud → sentiment
 */
/**
 * Satu baris kartu radio berlabel + contoh. Dipakai tiga setelan chart yang
 * bentuknya identik (Data labels, Date format, Date interval) — dulu markupnya
 * disalin per setelan, jadi menambah setelan keempat berarti menyalinnya lagi.
 */
function OptionCards<T extends string>(
  { title, options, value, onChange }:
  { title: string; options: readonly { id: T; label: string; sample: string }[]; value: T; onChange: (v: T) => void },
) {
  const t = useT()
  return (
    <div>
      <span style={PJ} className="block text-[11px] font-bold uppercase tracking-wider text-[#94a3b8] mb-2">{t(title)}</span>
      <div className="grid grid-cols-3 gap-2">
        {options.map(o => {
          const on = value === o.id
          return (
            <button key={o.id} onClick={() => onChange(o.id)} style={PJ}
              className={`px-2.5 py-2 rounded-lg border flex items-center gap-2 text-left transition-all ${on ? 'border-[#2C3079] bg-[#F1F2FB] text-[#2C3079] ring-1 ring-[#2C3079]' : 'border-[#e5e7eb] hover:bg-[#f9fafb] text-[#475569]'}`}>
              <span className={`w-4 h-4 rounded-full border flex items-center justify-center flex-shrink-0 ${on ? 'border-[#2C3079]' : 'border-[#cbd5e1]'}`}>
                {on && <span className="w-2 h-2 rounded-full bg-[#2C3079]" />}
              </span>
              <span className="min-w-0">
                <span className="block text-[12px] font-semibold">{t(o.label)}</span>
                <span className="block text-[10.5px] text-[#94a3b8] font-mono">{o.sample}</span>
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

export default function ChartSelectionModal({
  open, orgId, allowWordCloud = false, monthlyOnly = false, availableCompetitors = [], availablePillars = [], initialValueLabels = 'none', initialConfig = null, onClose, onSelect, onCustomMetricsChanged,
}: {
  open: boolean
  orgId: string
  allowWordCloud?: boolean
  /**
   * Slide Monthly Tracker: pilihannya hanya line chart berdimensi "Monthly", jadi
   * modal langsung membuka langkah pemilihan metrik. Di slide lain dimensi
   * "Monthly" tidak ditawarkan — ia milik slide ini saja.
   */
  monthlyOnly?: boolean
  availableCompetitors?: { id: string; label: string }[]
  /** Nama pilar konten yang punya data di channel & periode ini (kategori Content Pillars). */
  availablePillars?: string[]
  /** Chart yang sedang terpasang — format tanggal & pilihan pilar dipertahankan saat diganti. */
  initialConfig?: ChartConfig | null
  /** Mode label nilai chart yang sedang terpasang — dipertahankan saat chart diganti. */
  initialValueLabels?: ValueLabels
  onClose: () => void
  onSelect: (config: ChartConfig) => void
  onCustomMetricsChanged?: () => void
}) {
  const t = useT()
  const [step, setStep] = useState(1)
  const [category, setCategory] = useState<ChartCategory | null>(null)
  const [dimension, setDimension] = useState<LineDimension | null>(null)
  const [lineMetrics, setLineMetrics] = useState<string[]>([])
  const [orientation, setOrientation] = useState<BarOrientation>('vertical')
  const [barCategory, setBarCategory] = useState<string | null>(null)
  const [barMetrics, setBarMetrics] = useState<string[]>([])
  // Content Pillars only: put last month's bars next to this month's, per pillar.
  const [comparePeriod, setComparePeriod] = useState(false)
  const [competitorIds, setCompetitorIds] = useState<string[]>([])
  const [valueLabels, setValueLabels] = useState<ValueLabels>(initialValueLabels)
  const [dateFormat, setDateFormat] = useState<DateFormat>('day')
  const [dateTicks, setDateTicks] = useState<DateTicks>('default')
  // Pilar yang ditampilkan (Content Pillars). Kosong = semua pilar.
  const [pillars, setPillars] = useState<string[]>([])
  // Org custom metrics — selectable as line series (created/managed via CustomMetricModal).
  const [customMetrics, setCustomMetrics] = useState<CustomMetricDef[]>([])
  const [cmOpen, setCmOpen] = useState(false)
  const loadCustom = () => { listCustomMetrics(orgId).then(setCustomMetrics).catch(() => setCustomMetrics([])) }
  // Halaman di belakang tidak ikut bergulir saat overlay discroll.
  useEffect(() => {
    if (!open) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = prev }
  }, [open])
  useEffect(() => {
    if (!open) return
    loadCustom()
    setValueLabels(initialValueLabels)
    setDateFormat(initialConfig?.dateFormat ?? 'day')
    setDateTicks(initialConfig?.dateTicks ?? 'default')
    setPillars(initialConfig?.barPillars ?? [])
    // Edit (Post-UAT least priority): chart yang sudah dipasang dibuka langsung di
    // langkah terakhirnya dengan pilihan lamanya, jadi metrik yang terlewat cukup
    // dicentang — tidak perlu menyusun ulang dari jenis chart. Tombol Back tetap
    // bisa mundur untuk mengganti jenis / dimensi / kategori.
    const c = initialConfig
    if (c?.chartType === 'line' && (!monthlyOnly || c.dimension === 'monthly')) {
      setCategory('line'); setDimension(c.dimension ?? 'daymonth'); setLineMetrics(c.metrics ?? []); setStep(3)
    } else if (c?.chartType === 'bar' && c.barCategory && !monthlyOnly) {
      setCategory('bar'); setOrientation(c.barOrientation ?? 'vertical'); setBarCategory(c.barCategory)
      setBarMetrics(c.barMetrics ?? []); setComparePeriod(c.barCompare === 'period')
      setCompetitorIds(c.competitorIds ?? availableCompetitors.map(x => x.id)); setStep(4)
    } else if (c?.chartType === 'wordcloud' && allowWordCloud && !monthlyOnly) {
      setCategory('wordcloud'); setStep(2)
    } else if (monthlyOnly) { setCategory('line'); setDimension('monthly'); setStep(3) }
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!open) return null

  const allCompIds = availableCompetitors.map(c => c.id)
  const reset = () => {
    setStep(1); setCategory(null); setDimension(null); setLineMetrics([])
    setOrientation('vertical'); setBarCategory(null); setBarMetrics([])
    setComparePeriod(false); setCompetitorIds([])
  }
  const close = () => { reset(); onClose() }

  const back = () => {
    if (step === 4) { setStep(3); setBarMetrics([]); setComparePeriod(false) }
    else if (step === 3) {
      if (category === 'bar') { setStep(2); setBarCategory(null) }
      else { setStep(2); setLineMetrics([]) }
    } else if (step === 2) { setStep(1); setDimension(null); setOrientation('vertical') }
  }

  const toggleLine = (id: string) => {
    setLineMetrics(prev => {
      if (prev.includes(id)) return prev.filter(m => m !== id)
      if (id === 'sentiments') return ['sentiments']
      if (prev.includes('sentiments')) return [id]
      if (prev.length >= MAX_LINE_METRICS) return prev
      return [...prev, id]
    })
  }
  const toggleBar = (id: string) =>
    setBarMetrics(prev => (prev.includes(id) ? prev.filter(m => m !== id) : [...prev, id]))
  const toggleComp = (id: string) =>
    setCompetitorIds(prev => (prev.includes(id) ? prev.filter(c => c !== id) : [...prev, id]))

  const pillarOn = (p: string) => pillars.length === 0 || pillars.includes(p)
  const togglePillar = (p: string) => setPillars(prev => {
    const cur = prev.length ? prev : availablePillars
    const next = cur.includes(p) ? cur.filter(x => x !== p) : [...cur, p]
    // Minimal satu pilar: melepas yang terakhir diabaikan, bukan diam-diam
    // berubah jadi "semua pilar" (yang juga disimpan sebagai array kosong).
    if (next.length === 0) return prev
    return next.length === availablePillars.length ? [] : next
  })
  // Pilihan tersimpan yang semua pilarnya sudah tidak ada lagi tidak dikirim.
  const pillarFilter = pillars.filter(p => availablePillars.includes(p)).length ? pillars : []

  const confirm = () => {
    if (category === 'line') onSelect({
      chartType: 'line', dimension: dimension ?? 'daymonth', metrics: lineMetrics, valueLabels,
      ...((dimension ?? 'daymonth') === 'daymonth' && dateFormat !== 'day' ? { dateFormat } : {}),
      ...((dimension ?? 'daymonth') === 'daymonth' && dateTicks !== 'default' ? { dateTicks } : {}),
    })
    else if (category === 'bar') onSelect({
      chartType: 'bar', barOrientation: orientation, barCategory: barCategory ?? undefined, barMetrics, valueLabels,
      ...(barCategory === 'content_pillars' && comparePeriod ? { barCompare: 'period' as const } : {}),
      ...(barCategory === 'competitors' ? { competitorIds } : {}),
      // Semua pilar tercentang = tidak menyaring, supaya pilar baru bulan depan ikut tampil.
      ...(barCategory === 'content_pillars' && pillarFilter.length ? { barPillars: pillarFilter } : {}),
    })
    close()
  }

  const totalSteps = category === 'bar' ? 4 : category === 'wordcloud' ? 2 : 3
  const base = 'p-4 rounded-xl border border-[#e5e7eb] flex flex-col items-center justify-center gap-2 text-[#475569] hover:bg-[#f9fafb] hover:border-[#cbd5e1] transition-all hover:scale-[1.02]'
  const selected = 'border-[#2C3079] bg-[#F1F2FB] text-[#2C3079] ring-1 ring-[#2C3079]'

  const heading =
    step === 1 ? 'Select Chart Type'
    : step === 2 && category === 'line' ? 'Select Dimension'
    : step === 2 && category === 'bar' ? 'Select Orientation'
    : step === 2 && category === 'wordcloud' ? 'Select Sentiment'
    : step === 3 && category === 'line' ? 'Select Metrics'
    : step === 3 && category === 'bar' ? 'Select Category'
    : 'Select Metrics'

  return (
    // Satu-satunya scroll ada di overlay: modal tumbuh setinggi isinya dan ikut
    // bergulir bersama halaman overlay. Tidak ada max-height/overflow di dalam
    // modal — scroll bersarang memotong daftar metrik (feedback 2026-12-17).
    <div className="fixed inset-0 z-50 overflow-y-auto overscroll-contain" onClick={close}>
      <div className="fixed inset-0 bg-[#0f172a]/50 backdrop-blur-sm" />
      <div className="relative flex min-h-full items-center justify-center p-4 sm:p-8">
      <div onClick={e => e.stopPropagation()} className="relative w-full max-w-[680px] p-6 rounded-2xl bg-white shadow-[0_24px_60px_rgba(15,23,42,0.30)]">
        {/* Header */}
        <div className="flex justify-between items-center mb-4">
          <div className="flex items-center gap-3">
            {/* Back mundur sampai langkah 1 (pilihan jenis chart), termasuk saat
                mengedit chart yang sudah terpasang. Sempat dikunci berhenti di
                langkah 2 (feedback UAT 2026-11-09: mengganti satu metrik tidak
                boleh berarti menyusun ulang dari nol), tapi itu membuat chart yang
                terlanjur dibuat sebagai line TIDAK BISA diubah jadi bar — harus
                dihapus lalu dibuat ulang. Kunci dicabut 2026-12-09 atas permintaan
                klien; keluhan lama tetap terjawab karena modal tetap MEMBUKA di
                langkah terakhir, jadi langkah 1 kini pilihan, bukan tempat mendarat. */}
            {step > 1 && !monthlyOnly && (
              <button onClick={back} className="p-1.5 rounded-lg hover:bg-[#f1f5f9] transition-colors">
                <span className="material-symbols-outlined text-[18px] text-[#94a3b8]">arrow_back</span>
              </button>
            )}
            <div>
              <h3 style={PJ} className="font-bold text-[18px] text-[#0f172a]">{heading}</h3>
              <p className="text-[12px] text-[#94a3b8]">{monthlyOnly ? t('Line chart · month by month, Jan → report month') : `Step ${step} of ${totalSteps}`}</p>
            </div>
          </div>
          <button onClick={close}>
            <span className="material-symbols-outlined text-[20px] text-[#94a3b8]">close</span>
          </button>
        </div>

        {/* Step 1: chart type */}
        {step === 1 && (
          <div className={`grid ${allowWordCloud ? 'grid-cols-3' : 'grid-cols-2'} gap-4`}>
            <button onClick={() => { setCategory('line'); setStep(2) }} style={PJ} className={base}>
              <span className="material-symbols-outlined text-[32px] opacity-70">show_chart</span>
              <span className="text-[14px] font-bold">{t('Line Chart')}</span>
              <span className="text-[10px] text-[#94a3b8]">{t('Trends over time')}</span>
            </button>
            <button onClick={() => { setCategory('bar'); setStep(2) }} style={PJ} className={base}>
              <span className="material-symbols-outlined text-[32px] opacity-70">bar_chart</span>
              <span className="text-[14px] font-bold">{t('Bar Chart')}</span>
              <span className="text-[10px] text-[#94a3b8]">{t('Compare values')}</span>
            </button>
            {allowWordCloud && (
              <button onClick={() => { setCategory('wordcloud'); setStep(2) }} style={PJ} className={base}>
                <span className="material-symbols-outlined text-[32px] opacity-70">cloud</span>
                <span className="text-[14px] font-bold">{t('Word Cloud')}</span>
                <span className="text-[10px] text-[#94a3b8]">{t('Keyword visualization')}</span>
              </button>
            )}
          </div>
        )}

        {/* Step 2: word cloud sentiment */}
        {step === 2 && category === 'wordcloud' && (
          <div className="grid grid-cols-2 gap-3">
            {WORDCLOUD_SENTIMENTS.map(s => (
              <button key={s.id} onClick={() => { onSelect({ chartType: 'wordcloud', sentiment: s.id }); close() }} style={PJ} className={`${base} items-start text-left`}>
                <div className="flex items-center gap-2 w-full">
                  <span className="material-symbols-outlined text-[18px] opacity-60">favorite</span>
                  <span className="text-[14px] font-bold">{s.label}</span>
                </div>
                <span className="text-[10px] text-[#94a3b8] w-full">{s.desc}</span>
              </button>
            ))}
          </div>
        )}

        {/* Step 2: bar orientation */}
        {step === 2 && category === 'bar' && (
          <div className="grid grid-cols-2 gap-4">
            <button onClick={() => { setOrientation('vertical'); setStep(3) }} style={PJ} className={base}>
              <span className="material-symbols-outlined text-[32px] opacity-70">bar_chart</span>
              <span className="text-[14px] font-bold">{t('Vertical')}</span>
              <span className="text-[10px] text-[#94a3b8]">{t('Standard bar chart')}</span>
            </button>
            <button onClick={() => { setOrientation('horizontal'); setStep(3) }} style={PJ} className={base}>
              <span className="material-symbols-outlined text-[32px] opacity-70 rotate-90">bar_chart</span>
              <span className="text-[14px] font-bold">{t('Horizontal')}</span>
              <span className="text-[10px] text-[#94a3b8]">{t('Horizontal bar chart')}</span>
            </button>
          </div>
        )}

        {/* Step 2: line dimension */}
        {step === 2 && category === 'line' && (
          <div className="grid grid-cols-2 gap-3">
            {LINE_DIMENSIONS.filter(dim => dim.id !== 'monthly').map(dim => (
              <button key={dim.id} onClick={() => { setDimension(dim.id as LineDimension); setStep(3) }} style={PJ} className={`${base} items-start text-left`}>
                <div className="flex items-center gap-2 w-full">
                  <span className="material-symbols-outlined text-[18px] opacity-60">{dim.icon}</span>
                  <span className="text-[14px] font-bold">{dim.label}</span>
                </div>
                <span className="text-[10px] text-[#94a3b8] w-full">{dim.desc}</span>
              </button>
            ))}
          </div>
        )}

        {/* Step 3: bar category */}
        {step === 3 && category === 'bar' && (
          <div className="grid grid-cols-2 gap-3">
            {BAR_CATEGORIES.map(cat => (
              <button
                key={cat.id}
                onClick={() => {
                  setBarCategory(cat.id)
                  if (cat.id === 'competitors') setCompetitorIds(allCompIds)  // default all checked
                  setStep(4)
                }}
                style={PJ}
                className={`${base} items-start text-left`}
              >
                <div className="flex items-center gap-2 w-full">
                  <span className="material-symbols-outlined text-[18px] opacity-60">stacked_bar_chart</span>
                  <span className="text-[13px] font-bold">{cat.label}</span>
                </div>
                <span className="text-[10px] text-[#94a3b8] w-full">{cat.desc}</span>
              </button>
            ))}
          </div>
        )}

        {/* Step 3: line metrics */}
        {step === 3 && category === 'line' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <p className="text-[12px] text-[#94a3b8]">Select up to {MAX_LINE_METRICS} metrics</p>
              {lineMetrics.length > 0 && (
                <button onClick={() => setLineMetrics([])} className="text-[10.5px] text-[#2C3079] hover:underline font-semibold">{t('Clear all')}</button>
              )}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {LINE_METRICS.filter(m => !monthlyOnly || m.id !== 'sentiments').map(metric => {
                const isSel = lineMetrics.includes(metric.id)
                const sentSel = lineMetrics.includes('sentiments')
                const disabled = !isSel && (
                  lineMetrics.length >= MAX_LINE_METRICS ||
                  (sentSel && metric.id !== 'sentiments') ||
                  (lineMetrics.length > 0 && !sentSel && metric.id === 'sentiments')
                )
                return (
                  <button
                    key={metric.id}
                    onClick={() => !disabled && toggleLine(metric.id)}
                    disabled={disabled}
                    style={PJ}
                    className={`px-3 py-2 rounded-lg border flex items-center gap-2 text-left min-w-0 transition-all ${
                      isSel ? selected : disabled ? 'border-[#e5e7eb] bg-[#f1f3f5] text-[#b6bcc4] cursor-not-allowed opacity-60' : 'border-[#e5e7eb] hover:bg-[#f9fafb] text-[#475569]'
                    }`}
                  >
                    <span className={`w-4 h-4 flex-shrink-0 rounded border flex items-center justify-center text-[10px] ${isSel ? 'bg-[#2C3079] border-[#2C3079] text-white' : 'border-[#cbd5e1]'}`}>
                      {isSel && '✓'}
                    </span>
                    <span className={`material-symbols-outlined flex-shrink-0 text-[15px] ${disabled ? 'opacity-30' : 'opacity-60'}`}>{metric.icon}</span>
                    <span className="text-[12px] font-medium truncate" title={metric.label}>{metric.label}</span>
                  </button>
                )
              })}
            </div>
            {/* Custom metrics (org library) — selectable like a line metric.
                Tidak di mode Monthly: custom metric belum punya deret bulanan. */}
            {monthlyOnly ? null : customMetrics.length > 0 ? (
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span style={PJ} className="text-[11px] font-bold uppercase tracking-wider text-[#94a3b8]">{t('Custom Metrics')}</span>
                  <button onClick={() => setCmOpen(true)} className="flex items-center gap-1 text-[10.5px] text-[#2C3079] hover:underline font-semibold">
                    <span className="material-symbols-outlined text-[14px]">tune</span>Manage
                  </button>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {customMetrics.map(cm => {
                    const isSel = lineMetrics.includes(cm.id)
                    const sentSel = lineMetrics.includes('sentiments')
                    const disabled = !isSel && (lineMetrics.length >= MAX_LINE_METRICS || sentSel)
                    return (
                      <button key={cm.id} onClick={() => !disabled && toggleLine(cm.id)} disabled={disabled} style={PJ}
                        className={`px-3 py-2 rounded-lg border flex items-center gap-2 text-left min-w-0 transition-all ${isSel ? selected : disabled ? 'border-[#e5e7eb] bg-[#f1f3f5] text-[#b6bcc4] cursor-not-allowed opacity-60' : 'border-[#e5e7eb] hover:bg-[#f9fafb] text-[#475569]'}`}>
                        <span className={`w-4 h-4 flex-shrink-0 rounded border flex items-center justify-center text-[10px] ${isSel ? 'bg-[#2C3079] border-[#2C3079] text-white' : 'border-[#cbd5e1]'}`}>{isSel && '✓'}</span>
                        <span className={`material-symbols-outlined flex-shrink-0 text-[15px] ${disabled ? 'opacity-30' : 'opacity-60'}`}>calculate</span>
                        <span className="text-[12px] font-medium truncate" title={cm.name}>{cm.name}</span>
                      </button>
                    )
                  })}
                </div>
              </div>
            ) : (
              <button onClick={() => setCmOpen(true)} className="w-full flex items-center justify-center gap-1.5 py-2.5 rounded-lg border border-dashed border-[#d7dde3] text-[11.5px] font-semibold text-[#94a3b8] hover:border-[#2C3079] hover:text-[#2C3079] hover:bg-[#F1F2FB] transition-all">
                <span className="material-symbols-outlined text-[16px]">add</span>Create a custom metric
              </button>
            )}
            {(dimension ?? 'daymonth') === 'daymonth' && (
              <>
                <OptionCards title="Date format" options={DATE_FORMAT_OPTIONS} value={dateFormat} onChange={setDateFormat} />
                {/* Kerapatan label dipilih SETELAH formatnya: formatnya menentukan
                    tulisan tiap label, interval menentukan berapa yang muncul. */}
                <OptionCards title="Date interval" options={DATE_TICKS_OPTIONS} value={dateTicks} onChange={setDateTicks} />
              </>
            )}
            <OptionCards title="Data labels" options={VALUE_LABEL_OPTIONS} value={valueLabels} onChange={setValueLabels} />
            <button onClick={confirm} disabled={lineMetrics.length === 0} style={PJ}
              className={`w-full py-3 rounded-xl font-bold text-[13px] transition-all ${lineMetrics.length > 0 ? 'bg-[#2C3079] text-white hover:bg-[#20224F]' : 'bg-[#f1f3f5] text-[#b6bcc4] cursor-not-allowed'}`}>
              Apply ({lineMetrics.length} selected)
            </button>
          </div>
        )}

        {/* Step 4: bar metrics */}
        {step === 4 && category === 'bar' && barCategory && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <span style={PJ} className="text-[11px] font-bold uppercase tracking-wider text-[#94a3b8]">{t('Metrics')}</span>
              <button onClick={() => setBarMetrics([])} disabled={barMetrics.length === 0} className="text-[10.5px] text-[#2C3079] hover:underline font-semibold disabled:opacity-40 disabled:no-underline">{t('Clear all')}</button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {BAR_CATEGORIES.find(c => c.id === barCategory)?.metrics.map(metric => {
                const isSel = barMetrics.includes(metric.id)
                return (
                  <button key={metric.id} onClick={() => toggleBar(metric.id)} style={PJ}
                    className={`px-3 py-2 rounded-lg border flex items-center gap-2 text-left min-w-0 transition-all ${isSel ? selected : 'border-[#e5e7eb] hover:bg-[#f9fafb] text-[#475569]'}`}>
                    <span className={`w-4 h-4 flex-shrink-0 rounded border flex items-center justify-center text-[10px] ${isSel ? 'bg-[#2C3079] border-[#2C3079] text-white' : 'border-[#cbd5e1]'}`}>
                      {isSel && '✓'}
                    </span>
                    <span className="text-[12px] font-medium truncate" title={metric.label}>{metric.label}</span>
                  </button>
                )
              })}
            </div>
            {/* Content Pillars: compare the report month with the one before it. Each
                selected metric then shows two bars per pillar instead of one. */}
            {barCategory === 'content_pillars' && (
              <button
                onClick={() => setComparePeriod(v => !v)}
                style={PJ}
                className={`w-full p-3 rounded-lg border flex items-center gap-2.5 text-left transition-all ${
                  comparePeriod ? selected : 'border-[#e5e7eb] hover:bg-[#f9fafb] text-[#475569]'
                }`}
              >
                <span className={`w-5 h-5 rounded border flex items-center justify-center text-[11px] flex-shrink-0 ${comparePeriod ? 'bg-[#2C3079] border-[#2C3079] text-white' : 'border-[#cbd5e1]'}`}>
                  {comparePeriod && '✓'}
                </span>
                <span className="material-symbols-outlined text-[15px] opacity-60">compare_arrows</span>
                <span className="min-w-0">
                  <span className="block text-[12px] font-semibold">{t('Compare with previous month')}</span>
                  <span className="block text-[10.5px] text-[#94a3b8]">Each pillar gets a previous-month bar next to this month&rsquo;s</span>
                </span>
              </button>
            )}
            {/* Custom metrics — only for the time-bucketed bar categories (data available). */}
            {(barCategory === 'daily_performance' || barCategory === 'last3months_performance') && (
              customMetrics.length > 0 ? (
                <div className="border-t border-[#f0f1f2] pt-3">
                  <div className="flex items-center justify-between mb-2">
                    <span style={PJ} className="text-[11px] font-bold uppercase tracking-wider text-[#94a3b8]">{t('Custom Metrics')}</span>
                    <button onClick={() => setCmOpen(true)} className="flex items-center gap-1 text-[10.5px] text-[#2C3079] hover:underline font-semibold">
                      <span className="material-symbols-outlined text-[14px]">tune</span>Manage
                    </button>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {customMetrics.map(cm => {
                      const isSel = barMetrics.includes(cm.id)
                      return (
                        <button key={cm.id} onClick={() => toggleBar(cm.id)} style={PJ}
                          className={`px-3 py-2 rounded-lg border flex items-center gap-2 text-left min-w-0 transition-all ${isSel ? selected : 'border-[#e5e7eb] hover:bg-[#f9fafb] text-[#475569]'}`}>
                          <span className={`w-4 h-4 flex-shrink-0 rounded border flex items-center justify-center text-[10px] ${isSel ? 'bg-[#2C3079] border-[#2C3079] text-white' : 'border-[#cbd5e1]'}`}>{isSel && '✓'}</span>
                          <span className="material-symbols-outlined flex-shrink-0 text-[15px] opacity-60">calculate</span>
                          <span className="text-[12px] font-medium truncate" title={cm.name}>{cm.name}</span>
                        </button>
                      )
                    })}
                  </div>
                </div>
              ) : (
                <button onClick={() => setCmOpen(true)} className="w-full flex items-center justify-center gap-1.5 py-2.5 rounded-lg border border-dashed border-[#d7dde3] text-[11.5px] font-semibold text-[#94a3b8] hover:border-[#2C3079] hover:text-[#2C3079] hover:bg-[#F1F2FB] transition-all">
                  <span className="material-symbols-outlined text-[16px]">add</span>Create a custom metric
                </button>
              )
            )}
            {barCategory === 'competitors' && (
              <div className="border-t border-[#f0f1f2] pt-3">
                <div className="flex justify-between items-center mb-2">
                  <span style={PJ} className="text-[11px] font-bold uppercase tracking-wider text-[#94a3b8]">{t('Competitors')}</span>
                  {availableCompetitors.length > 0 && (
                    <button
                      onClick={() => setCompetitorIds(competitorIds.length === allCompIds.length ? [] : allCompIds)}
                      className="text-[10.5px] text-[#2C3079] hover:underline font-semibold"
                    >
                      {competitorIds.length === allCompIds.length ? 'Clear all' : 'Select all'}
                    </button>
                  )}
                </div>
                {availableCompetitors.length === 0 ? (
                  <p className="text-[11px] text-[#94a3b8]">{t('No competitor has data for this channel/period yet.')}</p>
                ) : (
                  <div className="grid grid-cols-2 gap-2">
                    {availableCompetitors.map(c => {
                      const on = competitorIds.includes(c.id)
                      return (
                        <button key={c.id} onClick={() => toggleComp(c.id)} style={PJ}
                          className={`p-2.5 rounded-lg border flex items-center gap-2 text-left transition-all ${on ? selected : 'border-[#e5e7eb] hover:bg-[#f9fafb] text-[#475569]'}`}>
                          <span className={`w-4 h-4 rounded border flex items-center justify-center text-[10px] ${on ? 'bg-[#2C3079] border-[#2C3079] text-white' : 'border-[#cbd5e1]'}`}>
                            {on && '✓'}
                          </span>
                          <span className="text-[12px] font-medium truncate" title={c.label}>{c.label}</span>
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
            )}
            {/* Post-UAT brief (Pillar Selection): tidak semua pilar ingin ditampilkan tiap bulan. */}
            {barCategory === 'content_pillars' && availablePillars.length > 0 && (
              <div className="border-t border-[#f0f1f2] pt-3">
                <div className="flex justify-between items-center mb-2">
                  <span style={PJ} className="text-[11px] font-bold uppercase tracking-wider text-[#94a3b8]">{t('Content pillars')}</span>
                  {pillars.length > 0 && (
                    <button onClick={() => setPillars([])} className="text-[10.5px] text-[#2C3079] hover:underline font-semibold">{t('Select all')}</button>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {availablePillars.map(p => {
                    const on = pillarOn(p)
                    return (
                      <button key={p} onClick={() => togglePillar(p)} style={PJ}
                        className={`p-2.5 rounded-lg border flex items-center gap-2 text-left transition-all ${on ? selected : 'border-[#e5e7eb] hover:bg-[#f9fafb] text-[#475569]'}`}>
                        <span className={`w-4 h-4 flex-shrink-0 rounded border flex items-center justify-center text-[10px] ${on ? 'bg-[#2C3079] border-[#2C3079] text-white' : 'border-[#cbd5e1]'}`}>
                          {on && '✓'}
                        </span>
                        <span className="text-[12px] font-medium truncate" title={p}>{p}</span>
                      </button>
                    )
                  })}
                </div>
              </div>
            )}
            <OptionCards title="Data labels" options={VALUE_LABEL_OPTIONS} value={valueLabels} onChange={setValueLabels} />
            <button onClick={confirm} disabled={barMetrics.length === 0} style={PJ}
              className={`w-full py-3 rounded-xl font-bold text-[13px] transition-all ${barMetrics.length > 0 ? 'bg-[#2C3079] text-white hover:bg-[#20224F]' : 'bg-[#f1f3f5] text-[#b6bcc4] cursor-not-allowed'}`}>
              Apply ({barMetrics.length} selected)
            </button>
          </div>
        )}
      </div>
      </div>

      <CustomMetricModal
        open={cmOpen}
        orgId={orgId}
        metrics={customMetrics}
        onClose={() => setCmOpen(false)}
        onChanged={() => { loadCustom(); onCustomMetricsChanged?.() }}
      />
    </div>
  )
}
