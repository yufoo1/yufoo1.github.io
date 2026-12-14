import {type ReactNode, useEffect, useMemo, useRef, useState} from 'react';
import Link from '@docusaurus/Link';

import papersData from '@site/src/data/papers.json';
import styles from './styles.module.css';

type SubGroupInfo = {
  label: string;
  count: number;
};

type GroupInfo = {
  label: string;
  count: number;
  subGroups: SubGroupInfo[];
};

type PaperRecord = {
  order: number;
  id: string;
  title: string;
  shortName: string;
  subtitle: string;
  url: string;
  categoryPath: string[];
  primaryGroup: string;
  subGroup: string | null;
  venue: string;
  venueType: string;
  year: number | null;
  sourceUrl: string | null;
  sourceLabel: string | null;
  authors: string;
  institutions: string[];
  rawInstitutions: string[];
};

type SortMode = 'reading' | 'year';
type ViewMode = 'table' | 'cards';

const ALL = '__all__';
const groups = papersData.groups as GroupInfo[];
const papers = papersData.papers as PaperRecord[];

const VENUE_PRIORITY: Record<string, number> = {
  OSDI: 1,
  SOSP: 2,
  NSDI: 3,
  SIGCOMM: 4,
  FAST: 5,
  ISCA: 6,
  MLSys: 7,
  PODC: 8,
  NeurIPS: 9,
  ICLR: 10,
  ACL: 11,
  COLM: 12,
  ICRA: 13,
  Nature: 14,
  技术报告: 20,
  官方博客: 21,
  arXiv: 22,
};

function getVenueTone(venueType: string): 'conf' | 'report' | 'blog' | 'arxiv' {
  if (venueType === '技术报告') return 'report';
  if (venueType === '官方博客') return 'blog';
  if (venueType === 'arXiv') return 'arxiv';
  return 'conf';
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function highlightText(text: string, tokens: string[]): ReactNode {
  if (!text || tokens.length === 0) return text;
  const pattern = new RegExp(`(${tokens.map(escapeRegExp).join('|')})`, 'gi');
  const parts = text.split(pattern);
  if (parts.length === 1) return text;
  return parts.map((part, idx) =>
    idx % 2 === 1 ? (
      <mark key={idx} className={styles.highlight}>
        {part}
      </mark>
    ) : (
      part
    ),
  );
}

function SearchIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true">
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </svg>
  );
}

function ExternalLinkIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="14"
      height="14"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true">
      <path d="M14 5h5v5" />
      <path d="M10 14 19 5" />
      <path d="M19 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h4" />
    </svg>
  );
}

function TableViewIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="14"
      height="14"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true">
      <path d="M3 6h18M3 12h18M3 18h18" />
    </svg>
  );
}

function CardsViewIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="14"
      height="14"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true">
      <rect x="3" y="3" width="8" height="8" rx="1.5" />
      <rect x="13" y="3" width="8" height="8" rx="1.5" />
      <rect x="3" y="13" width="8" height="8" rx="1.5" />
      <rect x="13" y="13" width="8" height="8" rx="1.5" />
    </svg>
  );
}

export default function PaperIndexConsole(): ReactNode {
  const [query, setQuery] = useState('');
  const [primaryGroup, setPrimaryGroup] = useState<string>(ALL);
  const [subGroup, setSubGroup] = useState<string>(ALL);
  const [venueFilter, setVenueFilter] = useState<string>(ALL);
  const [yearFilter, setYearFilter] = useState<string>(ALL);
  const [institutionFilter, setInstitutionFilter] = useState<string>(ALL);
  const [sortMode, setSortMode] = useState<SortMode>('reading');
  const [viewMode, setViewMode] = useState<ViewMode>('table');

  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (
        event.key === '/' &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey
      ) {
        const target = event.target as HTMLElement | null;
        const tag = target?.tagName;
        if (
          tag !== 'INPUT' &&
          tag !== 'TEXTAREA' &&
          tag !== 'SELECT' &&
          !target?.isContentEditable
        ) {
          event.preventDefault();
          searchInputRef.current?.focus();
        }
      } else if (
        event.key === 'Escape' &&
        document.activeElement === searchInputRef.current
      ) {
        if (query) {
          setQuery('');
        } else {
          searchInputRef.current?.blur();
        }
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [query]);

  const activeGroupObj = useMemo(
    () => groups.find((g) => g.label === primaryGroup) ?? null,
    [primaryGroup],
  );

  const categoryScopedPapers = useMemo(() => {
    return papers.filter((p) => {
      if (primaryGroup !== ALL && p.primaryGroup !== primaryGroup) return false;
      if (subGroup !== ALL && p.subGroup !== subGroup) return false;
      return true;
    });
  }, [primaryGroup, subGroup]);

  const venueOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of categoryScopedPapers) {
      counts.set(p.venueType, (counts.get(p.venueType) ?? 0) + 1);
    }
    if (venueFilter !== ALL && !counts.has(venueFilter)) {
      counts.set(venueFilter, 0);
    }
    return [...counts.entries()].sort(
      ([a], [b]) =>
        (VENUE_PRIORITY[a] ?? 99) - (VENUE_PRIORITY[b] ?? 99) ||
        a.localeCompare(b, 'zh-Hans-CN'),
    );
  }, [categoryScopedPapers, venueFilter]);

  const yearOptions = useMemo(() => {
    const counts = new Map<number, number>();
    for (const p of categoryScopedPapers) {
      if (p.year !== null) {
        counts.set(p.year, (counts.get(p.year) ?? 0) + 1);
      }
    }
    return [...counts.entries()].sort(([a], [b]) => b - a);
  }, [categoryScopedPapers]);

  const institutionOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of categoryScopedPapers) {
      for (const inst of p.institutions) {
        if (inst === '独立研究者') continue;
        counts.set(inst, (counts.get(inst) ?? 0) + 1);
      }
    }
    if (institutionFilter !== ALL && !counts.has(institutionFilter)) {
      counts.set(institutionFilter, 0);
    }
    return [...counts.entries()].sort(
      ([nameA, countA], [nameB, countB]) =>
        countB - countA || nameA.localeCompare(nameB, 'zh-Hans-CN'),
    );
  }, [categoryScopedPapers, institutionFilter]);

  const tokens = useMemo(
    () =>
      query
        .trim()
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean),
    [query],
  );

  const filteredPapers = useMemo(() => {
    const list = categoryScopedPapers.filter((p) => {
      if (venueFilter !== ALL && p.venueType !== venueFilter) return false;
      if (yearFilter !== ALL && String(p.year ?? '') !== yearFilter) {
        return false;
      }
      if (
        institutionFilter !== ALL &&
        !p.institutions.includes(institutionFilter)
      ) {
        return false;
      }
      if (tokens.length > 0) {
        const haystack = [
          p.title,
          p.shortName,
          p.venue,
          p.venueType,
          p.year ? String(p.year) : '',
          p.primaryGroup,
          p.subGroup ?? '',
          ...p.categoryPath,
          p.authors,
          ...p.institutions,
          ...p.rawInstitutions,
        ]
          .join(' ')
          .toLowerCase();
        if (!tokens.every((token) => haystack.includes(token))) {
          return false;
        }
      }
      return true;
    });

    if (sortMode === 'year') {
      return [...list].sort(
        (a, b) => (b.year ?? 0) - (a.year ?? 0) || a.order - b.order,
      );
    }
    return list;
  }, [
    categoryScopedPapers,
    venueFilter,
    yearFilter,
    institutionFilter,
    tokens,
    sortMode,
  ]);

  const yearSpan = useMemo(() => {
    const ys = papers
      .map((p) => p.year)
      .filter((y): y is number => y !== null);
    if (ys.length === 0) return '';
    return `${Math.min(...ys)}–${Math.max(...ys)}`;
  }, []);

  const hasActiveFilter =
    query.trim() !== '' ||
    primaryGroup !== ALL ||
    subGroup !== ALL ||
    venueFilter !== ALL ||
    yearFilter !== ALL ||
    institutionFilter !== ALL;

  function handleSelectPrimary(next: string) {
    setPrimaryGroup(next);
    setSubGroup(ALL);
  }

  function handleResetAll() {
    setQuery('');
    setPrimaryGroup(ALL);
    setSubGroup(ALL);
    setVenueFilter(ALL);
    setYearFilter(ALL);
    setInstitutionFilter(ALL);
  }

  function handleQuickCategoryClick(pGroup: string, sGroup: string | null) {
    setPrimaryGroup(pGroup);
    setSubGroup(sGroup ?? ALL);
  }

  return (
    <div className={styles.wrapper}>
      <section className={styles.heroCard}>
        <div className={styles.heroTop}>
          <div>
            <div className={styles.eyebrowRow}>
              <span className={styles.eyebrow}>PAPER INDEX</span>
              <span className={styles.statsPill}>
                {papers.length} 篇论文笔记 · {groups.length} 大方向
                {yearSpan ? ` · ${yearSpan}` : ''}
              </span>
            </div>
            <h1 className={styles.title}>文档首页 · 论文索引台</h1>
          </div>
        </div>

        <div className={styles.searchWrap}>
          <span className={styles.searchIcon}>
            <SearchIcon />
          </span>
          <input
            ref={searchInputRef}
            type="search"
            className={styles.searchInput}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="检索标题、简称、会议、年份、机构、作者或分类（支持空格多词组合，如 OSDI 北大）..."
            aria-label="检索论文"
          />
          {query ? (
            <button
              type="button"
              className={styles.clearButton}
              onClick={() => {
                setQuery('');
                searchInputRef.current?.focus();
              }}
              aria-label="清空检索">
              ×
            </button>
          ) : (
            <kbd className={styles.kbdHint} title="按 / 键快速聚焦搜索框">
              /
            </kbd>
          )}
        </div>
      </section>

      {/* Level-1 primary tabs */}
      <nav className={styles.primaryTabs} aria-label="一级研究方向">
        <button
          type="button"
          className={`${styles.primaryTab} ${
            primaryGroup === ALL ? styles.primaryTabActive : ''
          }`}
          onClick={() => handleSelectPrimary(ALL)}>
          <span>全部</span>
          <span className={styles.tabCount}>{papers.length}</span>
        </button>
        {groups.map((g) => (
          <button
            key={g.label}
            type="button"
            className={`${styles.primaryTab} ${
              primaryGroup === g.label ? styles.primaryTabActive : ''
            }`}
            onClick={() => handleSelectPrimary(g.label)}>
            <span>{g.label}</span>
            <span className={styles.tabCount}>{g.count}</span>
          </button>
        ))}
      </nav>

      {/* Level-2 sub-category pills */}
      {activeGroupObj && activeGroupObj.subGroups.length > 0 && (
        <div className={styles.subTabs} role="tablist" aria-label="子方向">
          <button
            type="button"
            role="tab"
            aria-selected={subGroup === ALL}
            className={`${styles.subTab} ${
              subGroup === ALL ? styles.subTabActive : ''
            }`}
            onClick={() => setSubGroup(ALL)}>
            全部子方向
            <span className={styles.subTabCount}>{activeGroupObj.count}</span>
          </button>
          {activeGroupObj.subGroups.map((sub) => (
            <button
              key={sub.label}
              type="button"
              role="tab"
              aria-selected={subGroup === sub.label}
              className={`${styles.subTab} ${
                subGroup === sub.label ? styles.subTabActive : ''
              }`}
              onClick={() => setSubGroup(sub.label)}>
              {sub.label}
              <span className={styles.subTabCount}>{sub.count}</span>
            </button>
          ))}
        </div>
      )}

      {/* Filter, sort & view controls */}
      <div className={styles.toolbar}>
        <div className={styles.filters}>
          <label className={styles.selectWrap}>
            <span className={styles.selectLabel}>发表</span>
            <select
              className={styles.select}
              value={venueFilter}
              onChange={(e) => setVenueFilter(e.target.value)}
              aria-label="按会议或类型筛选">
              <option value={ALL}>全部会议/类型</option>
              {venueOptions.map(([v, count]) => (
                <option key={v} value={v}>
                  {v} ({count})
                </option>
              ))}
            </select>
          </label>

          <label className={styles.selectWrap}>
            <span className={styles.selectLabel}>年份</span>
            <select
              className={styles.select}
              value={yearFilter}
              onChange={(e) => setYearFilter(e.target.value)}
              aria-label="按年份筛选">
              <option value={ALL}>全部年份</option>
              {yearOptions.map(([y, count]) => (
                <option key={y} value={String(y)}>
                  {y} ({count})
                </option>
              ))}
            </select>
          </label>

          <label className={styles.selectWrap}>
            <span className={styles.selectLabel}>机构</span>
            <select
              className={styles.select}
              value={institutionFilter}
              onChange={(e) => setInstitutionFilter(e.target.value)}
              aria-label="按机构筛选">
              <option value={ALL}>全部机构</option>
              {institutionOptions.map(([inst, count]) => (
                <option key={inst} value={inst}>
                  {inst} ({count})
                </option>
              ))}
            </select>
          </label>

          {hasActiveFilter && (
            <button
              type="button"
              className={styles.resetButton}
              onClick={handleResetAll}>
              重置筛选
            </button>
          )}
        </div>

        <div className={styles.rightControls}>
          <span className={styles.resultSummary}>
            <strong>{filteredPapers.length}</strong> / {papers.length} 篇
          </span>

          <div className={styles.segmented} role="group" aria-label="排序方式">
            <button
              type="button"
              className={`${styles.segBtn} ${
                sortMode === 'reading' ? styles.segBtnActive : ''
              }`}
              onClick={() => setSortMode('reading')}>
              目录顺序
            </button>
            <button
              type="button"
              className={`${styles.segBtn} ${
                sortMode === 'year' ? styles.segBtnActive : ''
              }`}
              onClick={() => setSortMode('year')}>
              年份倒序
            </button>
          </div>

          <div className={styles.segmented} role="group" aria-label="视图模式">
            <button
              type="button"
              className={`${styles.segBtn} ${
                viewMode === 'table' ? styles.segBtnActive : ''
              }`}
              onClick={() => setViewMode('table')}
              title="紧凑表格视图">
              <TableViewIcon />
              <span>表格</span>
            </button>
            <button
              type="button"
              className={`${styles.segBtn} ${
                viewMode === 'cards' ? styles.segBtnActive : ''
              }`}
              onClick={() => setViewMode('cards')}
              title="紧凑卡片视图">
              <CardsViewIcon />
              <span>卡片</span>
            </button>
          </div>
        </div>
      </div>

      {/* Empty state / Table / Cards */}
      {filteredPapers.length === 0 ? (
        <div className={styles.emptyState}>
          <p className={styles.emptyTitle}>没有找到匹配的论文</p>
          <p className={styles.emptyHint}>
            试试减少筛选条件或换个关键词（支持标题、简称、会议、年份、机构、作者）。
          </p>
          <button
            type="button"
            className={styles.emptyResetBtn}
            onClick={handleResetAll}>
            清空所有筛选
          </button>
        </div>
      ) : viewMode === 'table' ? (
        <div className={styles.tableCard}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th className={styles.colPaper}>论文</th>
                <th className={styles.colCategory}>分类</th>
                <th className={styles.colVenue}>发表</th>
                <th className={styles.colInst}>机构</th>
                <th className={styles.colSource}>原文</th>
              </tr>
            </thead>
            <tbody>
              {filteredPapers.map((paper) => {
                const tone = getVenueTone(paper.venueType);
                const visibleInsts = paper.institutions.filter(
                  (i) => i !== '独立研究者',
                );
                const shownInsts = visibleInsts.slice(0, 2);
                const extraInstCount = visibleInsts.length - shownInsts.length;
                const catLabel = paper.subGroup ?? paper.primaryGroup;

                return (
                  <tr key={paper.id} className={styles.row}>
                    <td className={styles.cellPaper}>
                      <Link className={styles.paperLink} to={paper.url}>
                        <span className={styles.shortName}>
                          {highlightText(paper.shortName, tokens)}
                        </span>
                        {paper.subtitle && (
                          <span className={styles.subtitle}>
                            : {highlightText(paper.subtitle, tokens)}
                          </span>
                        )}
                      </Link>
                    </td>

                    <td className={styles.cellCategory}>
                      <button
                        type="button"
                        className={styles.categoryChip}
                        title={paper.categoryPath.join(' / ')}
                        onClick={() =>
                          handleQuickCategoryClick(
                            paper.primaryGroup,
                            paper.subGroup,
                          )
                        }>
                        {primaryGroup === ALL && paper.subGroup && (
                          <span className={styles.categoryPrefix}>
                            {paper.primaryGroup.replace('大模型 · ', '')}
                            {' · '}
                          </span>
                        )}
                        {highlightText(catLabel, tokens)}
                      </button>
                    </td>

                    <td className={styles.cellVenue}>
                      <button
                        type="button"
                        className={`${styles.venueBadge} ${styles[`tone_${tone}`]}`}
                        title={`按 ${paper.venueType} 筛选`}
                        onClick={() =>
                          setVenueFilter(
                            venueFilter === paper.venueType
                              ? ALL
                              : paper.venueType,
                          )
                        }>
                        {highlightText(paper.venue, tokens)}
                      </button>
                    </td>

                    <td
                      className={styles.cellInst}
                      title={visibleInsts.join('、')}>
                      <div className={styles.instList}>
                        {shownInsts.map((inst) => (
                          <button
                            key={inst}
                            type="button"
                            className={`${styles.instChip} ${
                              institutionFilter === inst
                                ? styles.instChipActive
                                : ''
                            }`}
                            onClick={() =>
                              setInstitutionFilter(
                                institutionFilter === inst ? ALL : inst,
                              )
                            }>
                            {highlightText(inst, tokens)}
                          </button>
                        ))}
                        {extraInstCount > 0 && (
                          <span className={styles.instMore}>
                            +{extraInstCount}
                          </span>
                        )}
                      </div>
                    </td>

                    <td className={styles.cellSource}>
                      {paper.sourceUrl ? (
                        <a
                          className={styles.sourceLink}
                          href={paper.sourceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={`打开原文：${paper.sourceLabel ?? paper.sourceUrl}`}
                          aria-label={`打开 ${paper.shortName} 原文`}>
                          <ExternalLinkIcon />
                        </a>
                      ) : (
                        <span className={styles.sourceEmpty}>—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className={styles.cardGrid}>
          {filteredPapers.map((paper) => {
            const tone = getVenueTone(paper.venueType);
            const visibleInsts = paper.institutions.filter(
              (i) => i !== '独立研究者',
            );
            const shownInsts = visibleInsts.slice(0, 3);
            const extraInstCount = visibleInsts.length - shownInsts.length;

            return (
              <article key={paper.id} className={styles.paperCard}>
                <div className={styles.cardTop}>
                  <Link className={styles.cardTitleLink} to={paper.url}>
                    <span className={styles.cardShortName}>
                      {highlightText(paper.shortName, tokens)}
                    </span>
                  </Link>
                  <div className={styles.cardTopRight}>
                    <button
                      type="button"
                      className={`${styles.venueBadge} ${styles[`tone_${tone}`]}`}
                      onClick={() =>
                        setVenueFilter(
                          venueFilter === paper.venueType
                            ? ALL
                            : paper.venueType,
                        )
                      }>
                      {highlightText(paper.venue, tokens)}
                    </button>
                    {paper.sourceUrl && (
                      <a
                        className={styles.sourceLink}
                        href={paper.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={`打开原文：${paper.sourceLabel ?? paper.sourceUrl}`}
                        aria-label={`打开 ${paper.shortName} 原文`}>
                        <ExternalLinkIcon />
                      </a>
                    )}
                  </div>
                </div>

                {paper.subtitle && (
                  <Link className={styles.cardSubtitle} to={paper.url}>
                    {highlightText(paper.subtitle, tokens)}
                  </Link>
                )}

                <div className={styles.cardFooter}>
                  <button
                    type="button"
                    className={styles.categoryChip}
                    onClick={() =>
                      handleQuickCategoryClick(
                        paper.primaryGroup,
                        paper.subGroup,
                      )
                    }>
                    {paper.subGroup
                      ? `${paper.primaryGroup} · ${paper.subGroup}`
                      : paper.primaryGroup}
                  </button>

                  <div
                    className={styles.instList}
                    title={visibleInsts.join('、')}>
                    {shownInsts.map((inst) => (
                      <button
                        key={inst}
                        type="button"
                        className={`${styles.instChip} ${
                          institutionFilter === inst
                            ? styles.instChipActive
                            : ''
                        }`}
                        onClick={() =>
                          setInstitutionFilter(
                            institutionFilter === inst ? ALL : inst,
                          )
                        }>
                        {highlightText(inst, tokens)}
                      </button>
                    ))}
                    {extraInstCount > 0 && (
                      <span className={styles.instMore}>
                        +{extraInstCount}
                      </span>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
