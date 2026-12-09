// Katalog KPI — dipakai bersama oleh form (client) dan validasi API (server),
// jadi berkas ini tidak boleh mengimpor apa pun dari sisi server.
//
// SUMBER KEBENARANNYA ADA DI PROCEDURE, BUKAN DI SINI
//   `l2_gold.sp_calculate_kpi_achievement` memetakan `metrics_target` ke kolom
//   `l2_gold.brand_metric_daily` lewat satu CASE, dan `RAISE EXCEPTION` untuk
//   key di luar daftarnya. Jadi daftar di bawah harus persis sama dengan CASE
//   itu — menambah entri di sini tanpa menambah CASE-nya membuat penyimpanan
//   KPI gagal di tengah transaksi, bukan menghasilkan angka yang salah.

export const KPI_PLATFORMS = ['instagram', 'facebook', 'tiktok'] as const
export type KpiPlatform = (typeof KPI_PLATFORMS)[number]

/**
 * Key yang dipetakan procedure (migration 057). Urutannya = urutan tampil di
 * dropdown — mengikuti daftar "mandatory" deck revisi: tiap metrik diikuti
 * versi rata-rata per post-nya.
 */
export const KPI_METRICS = [
  'followers_growth', 'total_followers',
  'er_reach', 'avg_er_reach', 'er_views', 'avg_er_views',
  'engagement', 'avg_engagement', 'reach', 'avg_reach', 'views', 'avg_views',
  'impressions', 'video_views',
  'likes', 'avg_likes', 'comments', 'avg_comments', 'shares', 'avg_shares', 'saves', 'avg_saves',
  'post_count', 'new_followers', 'profile_visits', 'profile_reach', 'link_clicks',
] as const
export type KpiMetric = (typeof KPI_METRICS)[number]

export const KPI_METRIC_LABEL: Record<KpiMetric, string> = {
  followers_growth: 'Followers Growth',
  total_followers:  'Total Followers',
  er_reach:         'ER Reach',
  avg_er_reach:     'Avg. ER Reach per Post',
  er_views:         'ER Views',
  avg_er_views:     'Avg. ER Views per Post',
  engagement:       'Engagement',
  avg_engagement:   'Avg. Engagement per Post',
  reach:            'Reach',
  avg_reach:        'Avg. Reach per Post',
  views:            'Views',
  avg_views:        'Avg. Views per Post',
  impressions:      'Impressions',
  video_views:      'Video Views',
  likes:            'Likes',
  avg_likes:        'Avg. Likes per Post',
  comments:         'Comments',
  avg_comments:     'Avg. Comments per Post',
  shares:           'Shares',
  avg_shares:       'Avg. Shares per Post',
  saves:            'Saves',
  avg_saves:        'Avg. Saves per Post',
  post_count:       'Post Count',
  new_followers:    'New Followers',
  profile_visits:   'Profile Visits',
  profile_reach:    'Profile Reach',
  link_clicks:      'Link Clicks',
}

/**
 * Satuan nilai KPI: 'pct' = ER dalam persen (5.25 → "5.25%"), 'avg' = rata-rata
 * per post (dua desimal), 'count' = bilangan bulat. Dipakai form (step input,
 * akhiran %) dan semua tempat yang mencetak target/capaian.
 */
export type KpiUnit = 'count' | 'avg' | 'pct'
export const kpiMetricUnit = (m: KpiMetric): KpiUnit =>
  m.startsWith('er_') || m.startsWith('avg_er_') ? 'pct' : m.startsWith('avg_') ? 'avg' : 'count'

/**
 * Metrik yang BERAKUMULASI sepanjang periode (jumlah harian) — hanya untuk ini
 * target boleh di-pro-rata waktu. Total Followers adalah posisi (jumlah follower
 * per hari terakhir), bukan akumulasi: 9.000 dari target 10.000 di bulan ketiga
 * sudah 90%, bukan 360%.
 */
export const kpiAccumulates = (m: KpiMetric): boolean => kpiMetricUnit(m) === 'count' && m !== 'total_followers'

/**
 * Metrik yang boleh dipilih per platform.
 *
 * KENAPA DISARING, PADAHAL PROCEDURE MENERIMA SEMUANYA
 *   Yang disaring bukan metrik yang tidak didukung, tapi metrik yang KOLOM
 *   SUMBERNYA tidak pernah terisi untuk platform itu (dicek ke data aktual, per
 *   2026-09-10 — lihat docs/kpi/metrics-target-by-platform.md). Procedure tetap
 *   jalan untuk metrik seperti itu, hanya saja `achieved_value` selalu 0. Target
 *   yang mustahil tercapai lebih buruk daripada pilihan yang tidak ditawarkan:
 *   angkanya terlihat seperti hasil pengukuran, padahal tidak ada yang diukur.
 *
 *   Yang dibuang: `impressions` di Instagram & TikTok (selalu 0), `saves` di
 *   Facebook & TikTok (selalu 0), `views`/`video_views` di Facebook (42 dari
 *   343 baris), `reach`/`avg_reach` di TikTok.
 *
 *   ER Reach TikTok DIBUKA (per 2026-12-09, permintaan klien). Dulu ikut
 *   dibuang karena reach TikTok baru terisi di 35 dari 439 baris; sekarang
 *   2.202 dari 4.583 baris `l2_gold.post_metric` punya reach > 0 (avg ER Reach
 *   5,34%), jadi angkanya sudah terukur, bukan nol. `reach` dan `avg_reach`
 *   TikTok tetap TIDAK ditawarkan: keduanya metrik volume yang dijumlahkan ke
 *   seluruh post, jadi separuh post tanpa reach membuat totalnya terbaca lebih
 *   kecil dari kenyataan. ER Reach adalah rasio yang procedure-nya sudah
 *   memfilter `WHERE p.reach > 0` (migration 057), jadi post tanpa reach tidak
 *   menyeret hasilnya ke bawah.
 */
const ALLOWED: Record<KpiPlatform, readonly KpiMetric[]> = {
  instagram: ['followers_growth', 'total_followers', 'er_reach', 'avg_er_reach', 'er_views', 'avg_er_views',
              'engagement', 'avg_engagement', 'reach', 'avg_reach', 'views', 'avg_views', 'video_views',
              'likes', 'avg_likes', 'comments', 'avg_comments', 'shares', 'avg_shares', 'saves', 'avg_saves',
              'post_count', 'new_followers', 'profile_visits', 'profile_reach', 'link_clicks'],
  facebook:  ['followers_growth', 'total_followers', 'er_reach', 'avg_er_reach',
              'engagement', 'avg_engagement', 'reach', 'avg_reach', 'impressions',
              'likes', 'avg_likes', 'comments', 'avg_comments', 'shares', 'avg_shares',
              'post_count', 'new_followers', 'profile_visits', 'profile_reach', 'link_clicks'],
  // TikTok: reach sebagian terisi → ER Reach boleh, Avg Reach tidak; link clicks selalu 0.
  tiktok:    ['followers_growth', 'total_followers', 'er_reach', 'avg_er_reach', 'er_views', 'avg_er_views',
              'engagement', 'avg_engagement', 'views', 'avg_views', 'video_views',
              'likes', 'avg_likes', 'comments', 'avg_comments', 'shares', 'avg_shares',
              'post_count', 'new_followers', 'profile_visits', 'profile_reach'],
}
// Urutan dropdown selalu mengikuti KPI_METRICS, berapa pun isi per platform.
export const KPI_METRICS_BY_PLATFORM: Record<KpiPlatform, readonly KpiMetric[]> = {
  instagram: KPI_METRICS.filter(m => ALLOWED.instagram.includes(m)),
  facebook:  KPI_METRICS.filter(m => ALLOWED.facebook.includes(m)),
  tiktok:    KPI_METRICS.filter(m => ALLOWED.tiktok.includes(m)),
}

/**
 * Operator target. Sengaja hanya '=' untuk sekarang (permintaan klien).
 *
 * Kolom `operation` memang disimpan, tapi procedure TIDAK membacanya: capaian
 * selalu dihitung `achieved / target * 100`. Jadi menambah '>=' atau '<=' di
 * sini tidak mengubah perhitungan apa pun sampai procedure-nya ikut diubah.
 */
export const KPI_OPERATIONS = ['='] as const
export type KpiOperation = (typeof KPI_OPERATIONS)[number]

/** Satu baris KPI seperti yang dikirim API ke client. */
export interface KpiRow {
  kpiId: string
  platform: KpiPlatform
  metric: KpiMetric
  operation: string
  valueTarget: number
  startDate: string   // YYYY-MM-DD
  endDate: string     // YYYY-MM-DD
  isActive: boolean
}

/**
 * Validasi perubahan target & periode KPI yang sudah ada (lihat updateBrandKpi).
 * Aturannya sama dengan parseKpiInput untuk field yang sama.
 */
export function parseKpiPatch(raw: unknown): { ok: true; value: { valueTarget: number; startDate: string; endDate: string } } | { ok: false; error: string } {
  const b = (raw ?? {}) as Record<string, unknown>
  const valueTarget = Number(b.valueTarget)
  if (!Number.isFinite(valueTarget) || valueTarget <= 0) return { ok: false, error: 'Nilai target harus lebih besar dari 0.' }
  if (!isDate(b.startDate) || !isDate(b.endDate)) return { ok: false, error: 'Periode belum lengkap.' }
  if (b.endDate < b.startDate) return { ok: false, error: 'Tanggal akhir mendahului tanggal mulai.' }
  return { ok: true, value: { valueTarget, startDate: b.startDate, endDate: b.endDate } }
}

/** Payload satu KPI yang dikirim client saat menyimpan. */
export interface KpiInput {
  platform: KpiPlatform
  metric: KpiMetric
  operation: KpiOperation
  valueTarget: number
  startDate: string
  endDate: string
}

const isPlatform = (v: unknown): v is KpiPlatform =>
  typeof v === 'string' && (KPI_PLATFORMS as readonly string[]).includes(v)
const isMetric = (v: unknown): v is KpiMetric =>
  typeof v === 'string' && (KPI_METRICS as readonly string[]).includes(v)
const isDate = (v: unknown): v is string =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v + 'T00:00:00Z'))

/**
 * Validasi + koersi satu payload dari client. Mengembalikan pesan kesalahan
 * (bukan null) supaya API bisa menyebut baris mana yang bermasalah.
 *
 * Dijalankan ULANG di server meski form sudah membatasi pilihannya: dropdown
 * hanya menahan orang, bukan request.
 */
export function parseKpiInput(raw: unknown): { ok: true; value: KpiInput } | { ok: false; error: string } {
  const b = (raw ?? {}) as Record<string, unknown>
  if (!isPlatform(b.platform)) return { ok: false, error: 'Platform tidak dikenal.' }
  if (!isMetric(b.metric)) return { ok: false, error: 'Metrik tidak dikenal.' }
  if (!KPI_METRICS_BY_PLATFORM[b.platform].includes(b.metric)) {
    return { ok: false, error: `${KPI_METRIC_LABEL[b.metric]} tidak tersedia untuk ${b.platform}.` }
  }
  if (!(KPI_OPERATIONS as readonly string[]).includes(b.operation as string)) {
    return { ok: false, error: 'Operator tidak dikenal.' }
  }
  const valueTarget = Number(b.valueTarget)
  if (!Number.isFinite(valueTarget) || valueTarget <= 0) return { ok: false, error: 'Nilai target harus lebih besar dari 0.' }
  if (!isDate(b.startDate) || !isDate(b.endDate)) return { ok: false, error: 'Periode belum lengkap.' }
  if (b.endDate < b.startDate) return { ok: false, error: 'Tanggal akhir mendahului tanggal mulai.' }

  return {
    ok: true,
    value: {
      platform: b.platform,
      metric: b.metric,
      operation: b.operation as KpiOperation,
      valueTarget,
      startDate: b.startDate,
      endDate: b.endDate,
    },
  }
}
