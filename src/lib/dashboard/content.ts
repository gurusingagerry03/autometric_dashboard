import pool from '@/lib/db'
import { windowsFromRange, type CustomRange } from './range'
import type { OverviewKpi, DashPlatform, TopPostRow } from '@/components/dashboard/data'
import { fmtNum, fmtInt, compact, compactSigned, fmtPct, fmtSignedPct, fmtPts, round2, pct2 } from './format'
import type { Translator } from '@/lib/i18n/translate'

/**
 * Gold/silver data access for the Content Overview dashboard, scoped to one org.
 *
 * Grain note (same as overview.ts): in l2_gold, `brand_id` = public.brands.id
 * (umbrella brand) so org scoping joins brands directly. In l1_silver,
 * `brand_id` = social_accounts.id, so scoping hops through brand_social_accounts
 * -> brands. Post-level detail (format, per-post metrics, completion_rate, watch
 * time, ER) comes from l2_gold.post_metric (brand_id = per-account, same join as
 * silver). EXCEPTION: FB link clicks have no gold column, so that single KPI still
 * reads l1_silver.unified_post.link_click.
 */

export type PlatformParam = 'all' | DashPlatform

export interface NamedBar { label: string; value: number; color: string }

export interface ContentOverviewPayload {
  kpis: OverviewKpi[]
  postTypePerf: NamedBar[]        // Instagram avg reach by format
  postTypeInsight: string
  contentVolume: { label: string; value: number }[]
  contentVolumeInsight: string
  topPosts: TopPostRow[]
  completionDist: { label: string; value: number }[]   // TikTok completion-rate buckets (% of videos)
  completionInsight: string
  reelWatch: { label: string; value: number }[]         // IG reels avg completion % by duration
  reelWatchInsight: string
  empty: boolean
}

const PALETTE = ['#1B8A80', '#e0a458', '#5fa783', '#d97a7a', '#8b7fc7', '#5b94b8']

// IG format -> card label for Post Type Performance. `format` is an editorial tag
// (l0_extra.instagram_post_extra_attribute) that stays null unless the brand tags
// its posts, so post_type — the platform's own media type, carried down from
// l0_raw.ig_media_snapshots.media_type — has to be mapped here too.
const IG_FORMAT_LABEL: Record<string, string> = {
  reels: 'Reels', carousel: 'Carousel', feed: 'Image', story: 'Story',
  carousel_album: 'Carousel', image: 'Image', video: 'Video',
}
// Instagram reports a Reel as media_type='VIDEO' — media_product_type carries the
// REELS flag but never reaches l0_raw — so recover it from the permalink or a
// non-zero runtime. Every VIDEO row synced from a live account is in fact a Reel.
function igFormatLabel(format: string | null, postType: string | null, link: string | null, durationS: number | null): string {
  const fmt = (format ?? '').trim()
  const tagged = IG_FORMAT_LABEL[fmt.toLowerCase()]
  if (tagged) return tagged
  const pt = (postType ?? '').trim().toLowerCase()
  if (pt === 'video' && ((link ?? '').includes('/reel/') || (durationS ?? 0) > 0)) return 'Reels'
  const known = IG_FORMAT_LABEL[pt]
  if (known) return known
  // an editorial tag the map does not know ('Motion'/'Static'/…) still deserves a bar
  const raw = fmt || (postType ?? '').trim()
  return raw ? raw.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()) : '—'
}
// per-platform media format -> Top Posts "Format" column label. Raw values differ
// per source (IG media_product_type, FB post_type, TikTok), so match on lower case.
const POST_FORMAT_LABEL: Record<string, string> = {
  reel: 'Reel', reels: 'Reel', 'ig reel': 'Reel', clips: 'Reel',
  video: 'Video', videos: 'Video', video_inline: 'Video', native_video: 'Video', igtv: 'Video',
  carousel: 'Carousel', carousel_album: 'Carousel', sidecar: 'Carousel', album: 'Carousel',
  'ig carousel': 'Carousel',
  feed: 'Image', photo: 'Image', image: 'Image', 'ig image': 'Image',
  link: 'Link', story: 'Story', stories: 'Story',
}
// `format` wins when it maps to a known label; otherwise fall back to post_type
// (some rows carry editorial tags like 'Motion'/'Static' in format).
function postFormatLabel(format: string | null, postType: string | null): string {
  for (const raw of [format, postType]) {
    const label = POST_FORMAT_LABEL[(raw ?? '').trim().toLowerCase()]
    if (label) return label
  }
  const raw = (format ?? postType ?? '').trim()
  return raw ? raw.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()) : '—'
}

// ── formatters ──────────────────────────────────────────────────────────────
const pct = (num: number, den: number) => (den > 0 ? (num / den) * 100 : 0)
function deltaStr(cur: number, prev: number): { delta: string; good: boolean } {
  if (prev <= 0) return { delta: cur > 0 ? 'new' : '0.00%', good: cur >= 0 }
  const d = ((cur - prev) / prev) * 100
  return { delta: fmtSignedPct(d), good: d >= 0 }
}
const ptsStr = (cur: number, prev: number) => ({
  delta: fmtPts(cur - prev), good: cur - prev >= 0,
})

// platform filter fragment uses $2; gold queries share param order [orgId, platform, start, end, brandId]
const PLAT = `($2 = 'all' OR {col}.platform = $2)`
// parse a "79%" text completion_rate into a 0..100 numeric
const CR_NUM = `NULLIF(regexp_replace({col}.completion_rate, '[^0-9.]', '', 'g'), '')::numeric`

interface Window { start: string; end: string }

// ── anchor + windows (anchored on gold, like overview) ────────────────────────
async function resolveWindows(orgId: string, platform: PlatformParam, days: number, brandId: string | null, custom: CustomRange | null = null) {
  if (custom) return windowsFromRange(custom)
  const { rows } = await pool.query<{ d: string | null }>(
    `SELECT to_char(max(bmd.metric_date), 'YYYY-MM-DD') d
       FROM l2_gold.brand_metric_daily bmd
       JOIN public.brands b ON b.id = bmd.brand_id AND b.deleted_at IS NULL
      WHERE b.organization_id = $1 AND (${PLAT.replace('{col}', 'bmd')})
        AND ($3::uuid IS NULL OR bmd.brand_id = $3)`,
    [orgId, platform, brandId],
  )
  const anchor = rows[0]?.d
  if (!anchor) return null
  const a = new Date(anchor + 'T00:00:00Z')
  const iso = (d: Date) => d.toISOString().slice(0, 10)
  const minus = (base: Date, n: number) => { const d = new Date(base); d.setUTCDate(d.getUTCDate() - n); return d }
  const cur: Window = { start: iso(minus(a, days - 1)), end: anchor }
  const prev: Window = { start: iso(minus(a, days * 2 - 1)), end: iso(minus(a, days)) }
  return { anchor, cur, prev }
}

// ── KPI totals (gold = posts + IG saves) ──────────────────────────────────────
interface GoldKpiTotals { posts: number; igSaves: number; igErden: number }

async function goldKpiTotals(orgId: string, platform: PlatformParam, w: Window, brandId: string | null): Promise<GoldKpiTotals> {
  const { rows } = await pool.query(
    `SELECT
        COALESCE(SUM(bmd.post_count),0)::float                                          posts,
        COALESCE(SUM(bmd.saves_sum)          FILTER (WHERE bmd.platform='instagram'),0)::float igsaves,
        COALESCE(SUM(bmd.er_denominator_sum) FILTER (WHERE bmd.platform='instagram'),0)::float igerden
       FROM l2_gold.brand_metric_daily bmd
       JOIN public.brands b ON b.id = bmd.brand_id AND b.deleted_at IS NULL
      WHERE b.organization_id = $1 AND (${PLAT.replace('{col}', 'bmd')})
        AND bmd.metric_date BETWEEN $3 AND $4
        AND ($5::uuid IS NULL OR bmd.brand_id = $5)`,
    [orgId, platform, w.start, w.end, brandId],
  )
  return { posts: rows[0].posts, igSaves: rows[0].igsaves, igErden: rows[0].igerden }
}

// per-day gold sparks: posts + IG saves rate
async function goldKpiDaily(orgId: string, platform: PlatformParam, w: Window, brandId: string | null) {
  const { rows } = await pool.query<{ posts: number; igsaves: number; igerden: number }>(
    `SELECT
        COALESCE(SUM(bmd.post_count),0)::float                                          posts,
        COALESCE(SUM(bmd.saves_sum)          FILTER (WHERE bmd.platform='instagram'),0)::float igsaves,
        COALESCE(SUM(bmd.er_denominator_sum) FILTER (WHERE bmd.platform='instagram'),0)::float igerden
       FROM l2_gold.brand_metric_daily bmd
       JOIN public.brands b ON b.id = bmd.brand_id AND b.deleted_at IS NULL
      WHERE b.organization_id = $1 AND (${PLAT.replace('{col}', 'bmd')})
        AND bmd.metric_date BETWEEN $3 AND $4
        AND ($5::uuid IS NULL OR bmd.brand_id = $5)
      GROUP BY bmd.metric_date ORDER BY bmd.metric_date`,
    [orgId, platform, w.start, w.end, brandId],
  )
  return {
    posts: rows.map(r => Math.round(r.posts)),
    savesRate: rows.map(r => round2(pct(r.igsaves, r.igerden))),
  }
}

// ── KPI: TK completion (gold post_metric) + FB link clicks (silver unified_post —
//    no gold column for link clicks, so that one metric reads silver by necessity) ──
async function silverKpiTotals(orgId: string, platform: PlatformParam, w: Window, brandId: string | null) {
  const [c, l] = await Promise.all([
    pool.query<{ tkcompl: number | null }>(
      `SELECT AVG(${CR_NUM.replace('{col}', 'p')}) FILTER (WHERE p.platform='tiktok')::float tkcompl
         FROM l2_gold.post_metric p
         JOIN public.brand_social_accounts bsa ON bsa.social_account_id = p.brand_id
         JOIN public.brands b ON b.id = bsa.brand_id AND b.deleted_at IS NULL
        WHERE b.organization_id = $1 AND (${PLAT.replace('{col}', 'p')})
          AND p.post_date::date BETWEEN $3 AND $4
          AND ($5::uuid IS NULL OR bsa.brand_id = $5)`,
      [orgId, platform, w.start, w.end, brandId],
    ),
    pool.query<{ fbclicks: number }>(
      `SELECT COALESCE(SUM(p.link_click) FILTER (WHERE p.platform='facebook'),0)::float fbclicks
         FROM l1_silver.unified_post p
         JOIN public.brand_social_accounts bsa ON bsa.social_account_id = p.brand_id
         JOIN public.brands b ON b.id = bsa.brand_id AND b.deleted_at IS NULL
        WHERE b.organization_id = $1 AND (${PLAT.replace('{col}', 'p')})
          AND p.post_date::date BETWEEN $3 AND $4
          AND ($5::uuid IS NULL OR bsa.brand_id = $5)`,
      [orgId, platform, w.start, w.end, brandId],
    ),
  ])
  return { tkCompl: c.rows[0]?.tkcompl ?? 0, fbClicks: l.rows[0]?.fbclicks ?? 0 }
}

async function silverKpiDaily(orgId: string, platform: PlatformParam, w: Window, brandId: string | null) {
  const [c, l] = await Promise.all([
    pool.query<{ tkcompl: number | null }>(
      `SELECT AVG(${CR_NUM.replace('{col}', 'p')}) FILTER (WHERE p.platform='tiktok')::float tkcompl
         FROM l2_gold.post_metric p
         JOIN public.brand_social_accounts bsa ON bsa.social_account_id = p.brand_id
         JOIN public.brands b ON b.id = bsa.brand_id AND b.deleted_at IS NULL
        WHERE b.organization_id = $1 AND (${PLAT.replace('{col}', 'p')})
          AND p.post_date::date BETWEEN $3 AND $4
          AND ($5::uuid IS NULL OR bsa.brand_id = $5)
        GROUP BY p.post_date::date ORDER BY p.post_date::date`,
      [orgId, platform, w.start, w.end, brandId],
    ),
    pool.query<{ fbclicks: number }>(
      `SELECT COALESCE(SUM(p.link_click) FILTER (WHERE p.platform='facebook'),0)::float fbclicks
         FROM l1_silver.unified_post p
         JOIN public.brand_social_accounts bsa ON bsa.social_account_id = p.brand_id
         JOIN public.brands b ON b.id = bsa.brand_id AND b.deleted_at IS NULL
        WHERE b.organization_id = $1 AND (${PLAT.replace('{col}', 'p')})
          AND p.post_date::date BETWEEN $3 AND $4
          AND ($5::uuid IS NULL OR bsa.brand_id = $5)
        GROUP BY p.post_date::date ORDER BY p.post_date::date`,
      [orgId, platform, w.start, w.end, brandId],
    ),
  ])
  return {
    completion: c.rows.map(r => round2(r.tkcompl ?? 0)),
    clicks: l.rows.map(r => Math.round(r.fbclicks)),
  }
}

function buildKpis(
  curG: GoldKpiTotals, prevG: GoldKpiTotals,
  curS: { tkCompl: number; fbClicks: number }, prevS: { tkCompl: number; fbClicks: number },
  sg: Awaited<ReturnType<typeof goldKpiDaily>>, ss: Awaited<ReturnType<typeof silverKpiDaily>>,
  t: Translator,
): OverviewKpi[] {
  const savesCur = pct(curG.igSaves, curG.igErden), savesPrev = pct(prevG.igSaves, prevG.igErden)
  return [
    { key: 'posts', label: t('Total Posts (Period)'), icon: 'grid_view', ...compact(curG.posts), ...deltaStr(curG.posts, prevG.posts), spark: sg.posts.length ? sg.posts : [0] },
    { key: 'saves', label: t('Avg. Saves Rate (IG)'), icon: 'bookmark', only: ['instagram'], value: fmtPct(savesCur), ...ptsStr(savesCur, savesPrev), spark: sg.savesRate.length ? sg.savesRate : [0] },
    { key: 'compl', label: t('Avg. Completion Rate (TT)'), icon: 'smart_display', only: ['tiktok'], value: fmtPct(curS.tkCompl), ...ptsStr(curS.tkCompl, prevS.tkCompl), spark: ss.completion.length ? ss.completion : [0] },
    { key: 'clicks', label: t('Link Clicks (FB)'), icon: 'ads_click', only: ['facebook'], ...compact(curS.fbClicks), ...deltaStr(curS.fbClicks, prevS.fbClicks), spark: ss.clicks.length ? ss.clicks : [0] },
  ]
}

// ── Post Type Performance — IG avg reach by format (gold) ─────────────────────
async function postTypePerf(orgId: string, w: Window, brandId: string | null, t: Translator) {
  // Bucketing happens in JS, not GROUP BY, because the label rules (editorial
  // `format` first, then post_type, plus the Reel recovery) live in igFormatLabel.
  const { rows } = await pool.query<{
    format: string | null; post_type: string | null; link: string | null
    duration_s: number; reach: number
  }>(
    `SELECT p.format, p.post_type, p.link,
            COALESCE(p.duration_s,0)::float duration_s,
            COALESCE(p.reach,0)::float      reach
       FROM l2_gold.post_metric p
       JOIN public.brand_social_accounts bsa ON bsa.social_account_id = p.brand_id
       JOIN public.brands b ON b.id = bsa.brand_id AND b.deleted_at IS NULL
      WHERE b.organization_id = $1 AND p.platform = 'instagram'
        AND p.post_date::date BETWEEN $2 AND $3
        AND COALESCE(NULLIF(btrim(p.format), ''), p.post_type) IS NOT NULL
        -- Apify 'Sidecar' rows (public scrape) carry no reach → a misleading 0 bar
        AND lower(COALESCE(NULLIF(btrim(p.format), ''), p.post_type)) <> 'sidecar'
        AND ($4::uuid IS NULL OR bsa.brand_id = $4)`,
    [orgId, w.start, w.end, brandId],
  )
  const agg = new Map<string, { sum: number; n: number }>()
  for (const r of rows) {
    const key = igFormatLabel(r.format, r.post_type, r.link, r.duration_s)
    const cur = agg.get(key) ?? { sum: 0, n: 0 }
    agg.set(key, { sum: cur.sum + r.reach, n: cur.n + 1 })
  }
  const bars: NamedBar[] = [...agg.entries()]
    .map(([label, a]) => ({ label, value: Math.round(a.sum / a.n) }))
    .sort((a, b) => b.value - a.value)
    .map((bar, i) => ({ ...bar, label: t(bar.label), color: PALETTE[i % PALETTE.length] }))
  // finding: top format vs the next one
  const [top, second] = bars
  const insight = top
    ? second && second.value > 0
      ? t('{top} averages {mult}× more reach than {second} — the strongest distribution format on Instagram.',
          { top: top.label, mult: (top.value / second.value).toFixed(1), second: second.label })
      : t('{top} is the format with the highest average reach on Instagram.', { top: top.label })
    : t('No Instagram format data in this period yet.')
  return { postTypePerf: bars, postTypeInsight: insight }
}

// ── Content Volume by Week (gold post_count, bucketed weekly) ──────────────────
async function contentVolume(orgId: string, platform: PlatformParam, w: Window, brandId: string | null, t: Translator) {
  const { rows } = await pool.query<{ wk: string; posts: number }>(
    `SELECT to_char(date_trunc('week', bmd.metric_date), 'YYYY-MM-DD') wk,
            SUM(bmd.post_count)::int posts
       FROM l2_gold.brand_metric_daily bmd
       JOIN public.brands b ON b.id = bmd.brand_id AND b.deleted_at IS NULL
      WHERE b.organization_id = $1 AND (${PLAT.replace('{col}', 'bmd')})
        AND bmd.metric_date BETWEEN $3 AND $4
        AND ($5::uuid IS NULL OR bmd.brand_id = $5)
      GROUP BY date_trunc('week', bmd.metric_date)
      ORDER BY date_trunc('week', bmd.metric_date)`,
    [orgId, platform, w.start, w.end, brandId],
  )
  const volume = rows.map((r, i) => ({ label: `W${i + 1}`, value: r.posts }))
  // finding: biggest week-over-week drop
  let worst = { i: -1, drop: 0 }
  for (let i = 1; i < volume.length; i++) {
    const prev = volume[i - 1].value
    if (prev > 0) {
      const drop = (prev - volume[i].value) / prev
      if (drop > worst.drop) worst = { i, drop }
    }
  }
  const insight = worst.i >= 0 && worst.drop >= 0.15
    ? t('{week} saw posting volume drop {pct}% against the week before — audiences punish inconsistency, so keep the rhythm.',
        { week: volume[worst.i].label, pct: pct2(worst.drop * 100) })
    : volume.length
      ? t('Posting volume is fairly consistent week to week in this period.')
      : t('No posting volume data in this period yet.')
  return { contentVolume: volume, contentVolumeInsight: insight }
}

// ── Top Posts table (silver, ranked by engagement_rate) ───────────────────────
async function topPosts(orgId: string, platform: PlatformParam, w: Window, brandId: string | null, t: Translator): Promise<TopPostRow[]> {
  const { rows } = await pool.query<{
    platform: DashPlatform; caption: string | null; format: string | null; post_type: string | null
    reach: number; views: number; likes: number; comments: number; shares: number; er: number | null; boosted: boolean
    link: string | null
  }>(
    `SELECT p.platform, p.caption, p.format, p.post_type, p.link,
            COALESCE(p.reach,0)::int reach, COALESCE(p.views,0)::int views,
            COALESCE(p.likes,0)::int likes, COALESCE(p.comments,0)::int comments,
            COALESCE(p.shares,0)::int shares,
            ((CASE WHEN p.platform = 'tiktok' THEN p.er_views ELSE p.er_reach END) * 100)::float er,
            COALESCE(p.is_boosted,false) boosted
       FROM l2_gold.post_metric p
       JOIN public.brand_social_accounts bsa ON bsa.social_account_id = p.brand_id
       JOIN public.brands b ON b.id = bsa.brand_id AND b.deleted_at IS NULL
      WHERE b.organization_id = $1 AND (${PLAT.replace('{col}', 'p')})
        AND p.post_date::date BETWEEN $3 AND $4
        AND ($5::uuid IS NULL OR bsa.brand_id = $5)
      ORDER BY (CASE WHEN p.platform = 'tiktok' THEN p.er_views ELSE p.er_reach END) DESC NULLS LAST
      LIMIT 10`,
    [orgId, platform, w.start, w.end, brandId],
  )
  return rows.map((r, i) => {
    return {
      rank: i + 1,
      platform: r.platform,
      caption: (r.caption || t('(no caption)')).replace(/\s+/g, ' ').trim(),
      format: postFormatLabel(r.format, r.post_type),
      reach: r.reach, views: r.views, likes: r.likes, comments: r.comments,
      shares: r.shares,
      er: round2(r.er ?? 0),
      tag: r.boosted ? 'Boosted' : 'Organic',
      link: r.link,
    }
  })
}

// ── TikTok completion-rate distribution (silver) ──────────────────────────────
async function completionDist(orgId: string, w: Window, brandId: string | null, t: Translator) {
  const { rows } = await pool.query<{ b1: number; b2: number; b3: number; b4: number; total: number }>(
    `WITH cr AS (
        SELECT ${CR_NUM.replace('{col}', 'p')} v
          FROM l2_gold.post_metric p
          JOIN public.brand_social_accounts bsa ON bsa.social_account_id = p.brand_id
          JOIN public.brands b ON b.id = bsa.brand_id AND b.deleted_at IS NULL
         WHERE b.organization_id = $1 AND p.platform = 'tiktok'
           AND p.post_date::date BETWEEN $2 AND $3
           AND p.completion_rate IS NOT NULL
           AND ($4::uuid IS NULL OR bsa.brand_id = $4)
     )
     SELECT
        COUNT(*) FILTER (WHERE v <  25)               ::int b1,
        COUNT(*) FILTER (WHERE v >= 25 AND v < 50)    ::int b2,
        COUNT(*) FILTER (WHERE v >= 50 AND v < 75)    ::int b3,
        COUNT(*) FILTER (WHERE v >= 75)               ::int b4,
        COUNT(*)                                      ::int total
       FROM cr WHERE v IS NOT NULL`,
    [orgId, w.start, w.end, brandId],
  )
  const r = rows[0] ?? { b1: 0, b2: 0, b3: 0, b4: 0, total: 0 }
  const total = r.total || 1
  const dist = [
    { label: '0–25%', value: round2(pct(r.b1, total)) },
    { label: '25–50%', value: round2(pct(r.b2, total)) },
    { label: '50–75%', value: round2(pct(r.b3, total)) },
    { label: '75–100%', value: round2(pct(r.b4, total)) },
  ]
  const pastHalf = round2(pct(r.b3 + r.b4, total))
  const insight = r.total
    ? (pastHalf >= 50
        ? t('{pct}% of videos are watched past the halfway point — above the 50% retention benchmark.', { pct: pct2(pastHalf) })
        : t('{pct}% of videos are watched past the halfway point, still under the 50% retention benchmark.', { pct: pct2(pastHalf) }))
    : t('No TikTok completion rate data in this period yet.')
  return { completionDist: dist, completionInsight: insight }
}

// ── Reel watch time by duration (silver, IG) ──────────────────────────────────
const DUR_BUCKETS = ['0–15s', '15–30s', '30–45s', '45–60s', '60s+']
async function reelWatch(orgId: string, w: Window, brandId: string | null, t: Translator) {
  const { rows } = await pool.query<{ bucket: string; comp: number }>(
    `SELECT
        CASE
          WHEN p.duration_s < 15 THEN '0–15s'
          WHEN p.duration_s < 30 THEN '15–30s'
          WHEN p.duration_s < 45 THEN '30–45s'
          WHEN p.duration_s < 60 THEN '45–60s'
          ELSE '60s+'
        END bucket,
        AVG(LEAST(100, p.avg_watch_time / p.duration_s * 100))::float comp
       FROM l2_gold.post_metric p
       JOIN public.brand_social_accounts bsa ON bsa.social_account_id = p.brand_id
       JOIN public.brands b ON b.id = bsa.brand_id AND b.deleted_at IS NULL
      WHERE b.organization_id = $1 AND p.platform = 'instagram'
        AND p.post_date::date BETWEEN $2 AND $3
        AND p.duration_s > 0 AND p.avg_watch_time > 0
        AND ($4::uuid IS NULL OR bsa.brand_id = $4)
      GROUP BY 1`,
    [orgId, w.start, w.end, brandId],
  )
  const map = new Map(rows.map(r => [r.bucket, Math.round(r.comp)]))
  const reel = DUR_BUCKETS.map(b => ({ label: b, value: map.get(b) ?? 0 }))
  const present = reel.filter(r => r.value > 0)
  const best = present.slice().sort((a, b) => b.value - a.value)[0]
  const worst = present.slice().sort((a, b) => a.value - b.value)[0]
  const insight = best
    ? (worst && worst !== best
        ? t('{best} reels hold {bestPct}% average completion while {worst} drops to {worstPct}% — shorter runtimes retain viewers better.',
            { best: best.label, bestPct: best.value, worst: worst.label, worstPct: worst.value })
        : t('{best} reels hold {bestPct}% average completion — shorter runtimes retain viewers better.',
            { best: best.label, bestPct: best.value }))
    : t('No reel watch-time data in this period yet.')
  return { reelWatch: reel, reelWatchInsight: insight }
}

// ── orchestrator ──────────────────────────────────────────────────────────────
export async function getContentOverviewData(
  orgId: string, platform: PlatformParam, days: number, brandId: string | null = null,
  custom: CustomRange | null = null,
  // Insight sentences and KPI labels are composed here, so the language has to
  // reach this far in — the client cannot translate a sentence it did not build.
  t: Translator = (k: string) => k,
): Promise<ContentOverviewPayload> {
  const win = await resolveWindows(orgId, platform, days, brandId, custom)
  if (!win) {
    return {
      kpis: [], postTypePerf: [], postTypeInsight: '', contentVolume: [], contentVolumeInsight: '',
      topPosts: [], completionDist: [], completionInsight: '', reelWatch: [], reelWatchInsight: '', empty: true,
    }
  }
  const [curG, prevG, curS, prevS, sg, ss, ptp, vol, top, compl, reel] = await Promise.all([
    goldKpiTotals(orgId, platform, win.cur, brandId),
    goldKpiTotals(orgId, platform, win.prev, brandId),
    silverKpiTotals(orgId, platform, win.cur, brandId),
    silverKpiTotals(orgId, platform, win.prev, brandId),
    goldKpiDaily(orgId, platform, win.cur, brandId),
    silverKpiDaily(orgId, platform, win.cur, brandId),
    postTypePerf(orgId, win.cur, brandId, t),
    contentVolume(orgId, platform, win.cur, brandId, t),
    topPosts(orgId, platform, win.cur, brandId, t),
    completionDist(orgId, win.cur, brandId, t),
    reelWatch(orgId, win.cur, brandId, t),
  ])

  return {
    kpis: buildKpis(curG, prevG, curS, prevS, sg, ss, t),
    ...ptp,
    ...vol,
    topPosts: top,
    ...compl,
    ...reel,
    empty: false,
  }
}

// ── Raw post export (Post-UAT brief "RAW Data Page" — external usage) ────────
/**
 * Semua post di periode & filter yang sama dengan tabel Top Posts, sebagai baris
 * siap-CSV untuk pihak eksternal: performa channel + konten yang sederhana.
 *
 * Tabel di layar hanya 10 teratas; ekspor ini sengaja TIDAK dibatasi dan tidak
 * diperingkat — urut tanggal tayang, terbaru dulu, supaya bisa dicocokkan
 * dengan kalender konten. Angka mentah (tanpa pemisah ribuan) supaya langsung
 * terbaca sebagai angka di Excel/Sheets; ER dalam persen.
 */
export interface ContentExport { window: Window; header: string[]; rows: (string | number)[][] }

/** Penanda "metrik tidak tersedia" di ekspor; route CSV tidak memberi prefix ' padanya. */
export const NA = '-'
// Metrik yang tidak ada di API platform tsb (gold mengisinya 0/NULL) — SCRUM-962.
const UNAVAILABLE_METRICS: Record<string, { impressions?: true; saves?: true; reposts?: true }> = {
  facebook: { saves: true, reposts: true },
  tiktok: { impressions: true, reposts: true },
  instagram: { impressions: true },
}

export async function exportContentPosts(
  orgId: string, platform: PlatformParam, days: number, brandId: string | null,
  custom: CustomRange | null = null,
): Promise<ContentExport | null> {
  const win = await resolveWindows(orgId, platform, days, brandId, custom)
  if (!win) return null
  const { rows } = await pool.query<{
    post_date: string; brand: string; platform: string; format: string | null; post_type: string | null
    content_pillar: string | null; caption: string | null; link: string | null
    reach: number; views: number; impressions: number; likes: number; comments: number; shares: number
    saves: number; reposts: number; engagement: number; er_reach: number | null; er_views: number | null
    er_followers: number | null; boosted: boolean
  }>(
    `SELECT to_char(p.post_date, 'YYYY-MM-DD HH24:MI') post_date, b.name brand, p.platform,
            p.format, p.post_type, p.content_pillar, p.caption, p.link,
            COALESCE(p.reach,0)::bigint reach, COALESCE(p.views,0)::bigint views,
            COALESCE(p.impressions,0)::bigint impressions,
            COALESCE(p.likes,0)::bigint likes, COALESCE(p.comments,0)::bigint comments,
            COALESCE(p.shares,0)::bigint shares, COALESCE(p.saves,0)::bigint saves,
            COALESCE(p.reposts,0)::bigint reposts, COALESCE(p.engagement_owned,0)::bigint engagement,
            (p.er_reach * 100)::float er_reach, (p.er_views * 100)::float er_views,
            (p.er_followers * 100)::float er_followers,
            COALESCE(p.is_boosted,false) boosted
       FROM l2_gold.post_metric p
       JOIN public.brand_social_accounts bsa ON bsa.social_account_id = p.brand_id
       JOIN public.brands b ON b.id = bsa.brand_id AND b.deleted_at IS NULL
      WHERE b.organization_id = $1 AND (${PLAT.replace('{col}', 'p')})
        AND p.post_date::date BETWEEN $3 AND $4
        AND ($5::uuid IS NULL OR bsa.brand_id = $5)
      ORDER BY p.post_date DESC`,
    [orgId, platform, win.cur.start, win.cur.end, brandId],
  )
  // SCRUM-963: ER ditulis "3.45%" — Excel/Sheets membacanya sebagai angka
  // berformat persen (0.0345), bukan teks; null (pembagi 0) jadi "-".
  const er = (v: number | null) => (v == null ? NA : `${round2(v)}%`)
  // SCRUM-962: metrik yang tidak disediakan API platformnya ditulis "-", bukan 0,
  // supaya pembaca eksternal tidak mengira post itu benar-benar nol.
  const na = (platform: string, metric: 'impressions' | 'saves' | 'reposts', v: number) =>
    UNAVAILABLE_METRICS[platform]?.[metric] ? NA : Number(v)
  return {
    window: win.cur,
    header: [
      'Post Date', 'Brand', 'Platform', 'Format', 'Content Pillar', 'Caption', 'Link',
      'Reach', 'Views', 'Impressions', 'Likes', 'Comments', 'Shares', 'Saves', 'Reposts',
      'Engagement', 'ER Reach', 'ER Views', 'ER Followers', 'Tag',
    ],
    rows: rows.map(r => [
      r.post_date, r.brand, r.platform, postFormatLabel(r.format, r.post_type), r.content_pillar ?? '',
      (r.caption ?? '').replace(/\s+/g, ' ').trim(), r.link ?? '',
      Number(r.reach), Number(r.views), na(r.platform, 'impressions', r.impressions),
      Number(r.likes), Number(r.comments), Number(r.shares),
      na(r.platform, 'saves', r.saves), na(r.platform, 'reposts', r.reposts), Number(r.engagement),
      er(r.er_reach), er(r.er_views), er(r.er_followers), r.boosted ? 'Boosted' : 'Organic',
    ]),
  }
}
