#!/usr/bin/env node
/**
 * Syncs a Horizon output directory (data/summaries/) into src/data/news.json
 * so Docusaurus can render the latest daily tech briefing at /news.
 *
 * Usage:
 *   node horizon/sync-news.mjs [horizon-data-dir]
 */
import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();
const dataDir = process.argv[2] || path.join(rootDir, 'horizon', 'data');
const summariesDir = path.join(dataDir, 'summaries');
const outPath = path.join(rootDir, 'src', 'data', 'news.json');

if (!fs.existsSync(summariesDir)) {
  console.error(`No Horizon summaries directory found at: ${summariesDir}`);
  console.error('Run Horizon first with an LLM API key, e.g.:');
  console.error('  uv run --directory <Horizon-repo> horizon -c horizon/config.json -d horizon/data');
  process.exit(1);
}

const files = fs
  .readdirSync(summariesDir)
  .filter((f) => f.endsWith('.json'))
  .sort()
  .reverse();

if (files.length === 0) {
  console.error(`No Horizon JSON summary files found in ${summariesDir}`);
  process.exit(1);
}

const latestFile = path.join(summariesDir, files[0]);
const raw = JSON.parse(fs.readFileSync(latestFile, 'utf8'));
const rawItems = Array.isArray(raw) ? raw : raw.items || raw.entries || [];

const sectionOf = (profile, source) => {
  if (profile === 'tech-blog') return 'AI 与系统工程';
  if (String(source || '').toLowerCase().includes('github')) return '开源热点';
  return '科技与产业';
};

const normalized = {
  generatedAt: raw.generated_at || new Date().toISOString(),
  date: (raw.date || files[0].match(/\d{4}-\d{2}-\d{2}/)?.[0] || new Date().toISOString().slice(0, 10)),
  engine: 'Thysrael/Horizon v2.1.0',
  stats: {
    scanned: raw.total_items || rawItems.length,
    selected: rawItems.length,
    sources: Array.from(new Set(rawItems.map((i) => i.source || i.source_type).filter(Boolean))),
  },
  overview: raw.overview || raw.summary || '由 Horizon 自动抓取、打分并去重生成的每日科技简报。',
  items: rawItems.map((it, idx) => ({
    id: it.id || `item-${idx}`,
    profile: it.profile || 'tech-news',
    section: sectionOf(it.profile, it.source || it.source_type),
    score: Number(it.score ?? it.ai_score ?? 8.0),
    titleZh: it.title_zh || it.title || 'Untitled',
    titleOrig: it.title || '',
    source: it.source || it.source_type || 'RSS',
    publishedAt: String(it.published_at || '').slice(0, 10),
    url: it.url || '#',
    summary: it.summary_zh || it.summary || it.ai_summary || '',
    tags: Array.isArray(it.tags) ? it.tags.slice(0, 3) : [],
  })),
};

fs.writeFileSync(outPath, `${JSON.stringify(normalized, null, 2)}\n`, 'utf8');
console.log(`Synced ${normalized.items.length} Horizon items from ${latestFile} -> ${outPath}`);
