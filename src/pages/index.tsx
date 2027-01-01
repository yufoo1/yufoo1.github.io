import {useMemo, useState} from 'react';
import Link from '@docusaurus/Link';
import Layout from '@theme/Layout';

import newsData from '@site/src/data/news.json';
import papersData from '@site/src/data/papers.json';
import styles from './index.module.css';

type NewsItem = {
  id: string;
  profile: string;
  section: string;
  score: number;
  titleZh: string;
  titleOrig: string;
  source: string;
  publishedAt: string;
  url: string;
  summary: string;
  tags: string[];
};

type RelatedNote = {
  label: string;
  url: string;
};

const ALL_ITEMS = [...(newsData.items as NewsItem[])].sort(
  (a, b) => b.publishedAt.localeCompare(a.publishedAt) || b.score - a.score,
);
const PAPER_COUNT = (papersData.papers as unknown[]).length;
const SECTIONS = ['全部', 'AI 与系统工程', '科技与产业', '开源热点'];

const NOTE_MATCHERS: {keywords: string[]; note: RelatedNote}[] = [
  {
    keywords: ['vllm-omni', 'minicpm-o', 'full-duplex', '全双工', 'skydive'],
    note: {
      label: '全双工多模态推理专题',
      url: '/docs/blog/framework/full-duplex/full-duplex-inference',
    },
  },
  {
    keywords: ['verl', 'slime', 'miles', 'vime', '强化学习', 'rl training', 'rl infra', 'rollout'],
    note: {
      label: 'verl vs slime RL 专题',
      url: '/docs/blog/framework/rl/verl-vs-slime-rl-infra',
    },
  },
  {
    keywords: ['sglang'],
    note: {
      label: 'SGLang 笔记',
      url: '/docs/paper/llm/infra/engine/sglang-berkeley',
    },
  },
  {
    keywords: ['vllm', 'pagedattention'],
    note: {
      label: 'vLLM 笔记',
      url: '/docs/paper/llm/infra/engine/vllm-berkeley',
    },
  },
  {
    keywords: ['deepseek'],
    note: {
      label: 'DeepSeek-V4 笔记',
      url: '/docs/paper/llm/model/deepseek/deepseek-v4',
    },
  },
  {
    keywords: ['glm-5', 'glm'],
    note: {
      label: 'GLM-5 笔记',
      url: '/docs/paper/llm/model/glm/glm-5',
    },
  },
  {
    keywords: ['qwen'],
    note: {
      label: 'Qwen3.8-Next 笔记',
      url: '/docs/paper/llm/model/qwen/qwen3-8-next',
    },
  },
  {
    keywords: ['kimi'],
    note: {
      label: 'Kimi K3 笔记',
      url: '/docs/paper/llm/model/kimi/kimi-k3',
    },
  },
  {
    keywords: ['minimax'],
    note: {
      label: 'MiniMax MSA2 笔记',
      url: '/docs/paper/llm/model/minimax/msa2',
    },
  },
  {
    keywords: ['vla', 'embodied', '具身', 'robot'],
    note: {
      label: 'π1 具身 VLA 笔记',
      url: '/docs/paper/embodied-ai/model/vla/pi1-pi',
    },
  },
  {
    keywords: ['deepep', 'eplb', 'wide-ep', 'large-scale ep', 'flashmoe', 'step-3', 'afd', '专家并行'],
    note: {
      label: '大 EP 工程全景专题',
      url: '/docs/blog/framework/large-ep/large-scale-ep-guide',
    },
  },
  {
    keywords: ['moe', 'mixture of experts'],
    note: {
      label: '大 EP 工程全景专题',
      url: '/docs/blog/framework/large-ep/large-scale-ep-guide',
    },
  },
];

function findRelatedNote(item: NewsItem): RelatedNote | null {
  const haystack = `${item.titleZh} ${item.titleOrig} ${item.summary} ${item.tags.join(' ')}`.toLowerCase();
  for (const rule of NOTE_MATCHERS) {
    if (rule.keywords.some((kw) => haystack.includes(kw))) {
      return rule.note;
    }
  }
  return null;
}

export default function Home() {
  const [section, setSection] = useState('全部');
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return ALL_ITEMS.filter((item) => {
      if (section !== '全部' && item.section !== section) return false;
      if (!q) return true;
      return (
        item.titleZh.toLowerCase().includes(q) ||
        item.titleOrig.toLowerCase().includes(q) ||
        item.summary.toLowerCase().includes(q) ||
        item.source.toLowerCase().includes(q) ||
        item.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [section, query]);

  return (
    <Layout
      title="今日速览"
      description="yufoo1 的日常主页：每日科技简报与 AI 系统、大模型、具身智能研究笔记。">
      <main className={styles.page}>
        <div className={styles.wrap}>
          {/* Casual Everyday Header */}
          <header className={styles.header}>
            <div className={styles.topRow}>
              <span className={styles.dateLine}>{newsData.date} · 今日科技速览</span>
              <nav className={styles.quickNav} aria-label="知识库快捷入口">
                <Link to="/docs/" className={styles.navPillPrimary}>
                  论文库 ({PAPER_COUNT}) →
                </Link>
              </nav>
            </div>

            <div className={styles.titleBlock}>
              <h1>早安，yufoo1</h1>
            </div>

            <p className={styles.overview}>{newsData.overview}</p>
          </header>

          {/* Filter Toolbar */}
          <div className={styles.toolbar}>
            <div className={styles.tabs}>
              {SECTIONS.map((s) => {
                const count = s === '全部' ? ALL_ITEMS.length : ALL_ITEMS.filter((i) => i.section === s).length;
                return (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setSection(s)}
                    className={section === s ? styles.tabActive : styles.tab}>
                    {s} <span>{count}</span>
                  </button>
                );
              })}
            </div>
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="过滤关键词（vLLM / Gemini / 安全）..."
              className={styles.search}
              aria-label="筛选今日科技新闻"
            />
          </div>

          {/* Horizon Tech News Stream */}
          <section className={styles.list}>
            {filtered.map((item) => {
              const related = findRelatedNote(item);
              return (
                <article key={item.id} className={styles.item}>
                  <div className={styles.itemMeta}>
                    <span className={styles.sectionTag}>{item.section}</span>
                    <span className={styles.source}>{item.source}</span>
                    <span className={styles.date}>{item.publishedAt}</span>
                    <span className={styles.score} title="Horizon Profile 评分">
                      {item.score.toFixed(1)}
                    </span>
                  </div>

                  <h2 className={styles.itemTitle}>
                    <a href={item.url} target="_blank" rel="noreferrer">
                      {item.titleZh}
                      <span className={styles.extArrow} aria-hidden="true">
                        ↗
                      </span>
                    </a>
                  </h2>
                  <div className={styles.origTitle}>{item.titleOrig}</div>
                  <p className={styles.summary}>{item.summary}</p>

                  <div className={styles.tags}>
                    {item.tags.map((tag) => (
                      <span key={tag} className={styles.tag}>
                        {tag}
                      </span>
                    ))}
                    {related && (
                      <Link to={related.url} className={styles.relatedLink}>
                        站内笔记 · {related.label} →
                      </Link>
                    )}
                  </div>
                </article>
              );
            })}

            {filtered.length === 0 && <div className={styles.empty}>没有匹配的新闻条目。</div>}
          </section>
        </div>
      </main>
    </Layout>
  );
}
