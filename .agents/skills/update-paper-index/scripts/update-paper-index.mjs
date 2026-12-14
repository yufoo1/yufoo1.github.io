import {mkdir, readFile, readdir, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const START_MARKER = '<!-- paper-index:start -->';
const END_MARKER = '<!-- paper-index:end -->';
const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const repositoryRoot = path.resolve(scriptDirectory, '../../../..');
const paperRoot = path.join(repositoryRoot, 'docs/paper');
const indexPath = path.join(repositoryRoot, 'docs/index.md');
const dataPath = path.join(repositoryRoot, 'src/data/papers.json');
const checkOnly = process.argv.includes('--check');

function humanizeSlug(slug) {
  return slug
    .split('-')
    .filter(Boolean)
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join(' ');
}

function parseFrontMatter(source) {
  if (!source.startsWith('---')) {
    return {};
  }

  const end = source.indexOf('\n---', 3);
  if (end === -1) {
    return {};
  }

  const values = {};
  for (const line of source.slice(3, end).split(/\r?\n/)) {
    const match = line.match(/^([a-zA-Z_][\w-]*):\s*(.*?)\s*$/);
    if (match) {
      values[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2');
    }
  }
  return values;
}

function markdownLabel(value) {
  return value.replace(/([\\[\]])/g, '\\$1');
}

async function readCategory(directory) {
  const fallback = path.basename(directory);
  try {
    const metadata = JSON.parse(
      await readFile(path.join(directory, '_category_.json'), 'utf8'),
    );
    return {
      label: metadata.label || humanizeSlug(fallback),
      position: Number.isFinite(metadata.position)
        ? metadata.position
        : Number.POSITIVE_INFINITY,
      explicit: true,
    };
  } catch (error) {
    if (error.code !== 'ENOENT') {
      throw error;
    }
    return {
      label: humanizeSlug(fallback),
      position: Number.POSITIVE_INFINITY,
      explicit: false,
    };
  }
}

function stripMarkdownLinks(text) {
  return text.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1');
}

function stripSuperscripts(text) {
  return text.replace(/[¹²³⁴⁵⁶⁷⁸⁹⁰]+/g, '').trim();
}

function normalizeInstitution(name) {
  const cleaned = name.replace(/^[¹²³⁴⁵⁶⁷⁸⁹⁰\d\s]+/, '').trim();
  if (!cleaned) return '';
  const map = new Map([
    ['DeepSeek-AI', 'DeepSeek'],
    ['Microsoft Research', 'Microsoft'],
    ['Microsoft Research India', 'Microsoft'],
    ['Microsoft Research Asia', 'Microsoft'],
    ['Microsoft Azure Research', 'Microsoft'],
    ['Nanjing University', '南京大学'],
    ['MIT CSAIL', 'MIT'],
    ['MIT EECS', 'MIT'],
    ['University of Illinois Urbana-Champaign', 'UIUC'],
    ['Carnegie Mellon University', 'CMU'],
    ['Georgia Institute of Technology', 'Georgia Tech'],
    ['Stanford University', 'Stanford'],
    ['University of Washington', 'UW'],
    ['University of Wisconsin-Madison', 'UW-Madison'],
    ['University of British Columbia', 'UBC'],
    ['Seoul National University', 'SNU'],
    ['清华大学智能产业研究院', '清华大学'],
    ['Independent', '独立研究者'],
  ]);
  return map.get(cleaned) || cleaned;
}

function parsePaperMetadata(source, frontMatter) {
  let body = source;
  if (body.startsWith('---')) {
    const end = body.indexOf('\n---', 3);
    if (end !== -1) {
      body = body.slice(end + 4);
    }
  }

  const lines = body
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  // Skip H1 line
  const metaLines = lines.slice(1, 6).filter((line) => !line.startsWith('##'));
  const venueLine = metaLines.find((line) => !line.startsWith('作者：')) || '';
  const authorLine = metaLines.find((line) => line.startsWith('作者：')) || '';

  // Source URL & label
  const linkMatch = venueLine.match(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/);
  const sourceLabel = linkMatch ? linkMatch[1].trim() : null;
  const sourceUrl = linkMatch ? linkMatch[2].trim() : null;

  // Venue & year
  const plainVenue = stripMarkdownLinks(venueLine);
  const arxivMatch = venueLine.match(/arXiv:(\d{2})(\d{2})\.\d+/i);
  const arxivYear = arxivMatch ? 2000 + Number.parseInt(arxivMatch[1], 10) : null;

  const confMatch = plainVenue.match(
    /(?:发表于|后发表于)\s*([A-Za-z][A-Za-z0-9-]*)\s*'(\d{2})/,
  );
  const journalMatch = plainVenue.match(
    /(?:发表于|正式版发表于)\s*([A-Za-z][A-Za-z0-9-]*)\s*[（(](20\d{2})[）)]/,
  );
  const explicitYearMatch = plainVenue.match(/\b(20\d{2})\b/);

  let venue = '';
  let venueType = '';
  let year = frontMatter.year ? Number.parseInt(frontMatter.year, 10) : null;

  if (confMatch) {
    const confName = confMatch[1];
    const confYearShort = confMatch[2];
    venue = `${confName} '${confYearShort}`;
    venueType = confName;
    year = 2000 + Number.parseInt(confYearShort, 10);
  } else if (journalMatch) {
    const journalName = journalMatch[1];
    const journalYear = Number.parseInt(journalMatch[2], 10);
    venue = `${journalName} '${String(journalYear).slice(-2)}`;
    venueType = journalName;
    year = journalYear;
  } else if (plainVenue.includes('技术报告')) {
    year = year ?? arxivYear ?? (explicitYearMatch ? Number.parseInt(explicitYearMatch[1], 10) : null);
    venue = year ? `技术报告 '${String(year).slice(-2)}` : '技术报告';
    venueType = '技术报告';
  } else if (plainVenue.includes('官方博客')) {
    year = year ?? (explicitYearMatch ? Number.parseInt(explicitYearMatch[1], 10) : null);
    venue = year ? `官方博客 '${String(year).slice(-2)}` : '官方博客';
    venueType = '官方博客';
  } else if (arxivYear) {
    year = year ?? arxivYear;
    venue = `arXiv '${String(year).slice(-2)}`;
    venueType = 'arXiv';
  } else {
    year = year ?? (explicitYearMatch ? Number.parseInt(explicitYearMatch[1], 10) : null);
    venue = '论文';
    venueType = '其他';
  }

  // Authors & institutions
  let authors = '';
  let rawInstitutions = [];
  let institutions = [];
  if (authorLine) {
    const content = authorLine.replace(/^作者：\s*/, '');
    const parenMatch = content.match(/^(.*?)（([^（）]+)）\s*$/);
    if (parenMatch) {
      const authorPart = stripSuperscripts(parenMatch[1]);
      const instPart = parenMatch[2].trim();
      authors = authorPart;
      if (instPart === '团队署名') {
        const team = authorPart.replace(/\s*Team$/i, '').trim();
        rawInstitutions = [team].filter(Boolean);
      } else {
        rawInstitutions = instPart
          .split(/[，,、]/)
          .map((item) => item.replace(/^[¹²³⁴⁵⁶⁷⁸⁹⁰\d\s]+/, '').trim())
          .filter(Boolean);
      }
      institutions = rawInstitutions.map(normalizeInstitution).filter(Boolean);
    } else {
      authors = stripSuperscripts(content);
    }
  }
  institutions = [...new Set(institutions)];
  rawInstitutions = [...new Set(rawInstitutions)];

  return {
    venue,
    venueType,
    year,
    sourceUrl,
    sourceLabel,
    authors,
    institutions,
    rawInstitutions,
  };
}

async function readDocument(filePath) {
  const source = await readFile(filePath, 'utf8');
  const frontMatter = parseFrontMatter(source);
  const heading = source.match(/^#\s+(.+?)\s*$/m)?.[1];
  const title = frontMatter.title || heading || path.basename(filePath, '.md');
  const relativePath = path.relative(path.dirname(indexPath), filePath);
  const basename = path.basename(filePath, '.md');
  const displayTitle = (frontMatter.sidebar_label || title).replace(
    /\s+\{#[^}]+\}\s*$/,
    '',
  );
  const colonIdx = displayTitle.indexOf(': ');
  const shortName = colonIdx > 0 ? displayTitle.slice(0, colonIdx) : displayTitle;
  const subtitle = colonIdx > 0 ? displayTitle.slice(colonIdx + 2) : '';

  const relDirSegments = path
    .relative(path.join(repositoryRoot, 'docs'), path.dirname(filePath))
    .split(path.sep);
  const docSegments =
    relDirSegments[relDirSegments.length - 1] === basename
      ? relDirSegments
      : [...relDirSegments, basename];
  const url = `/docs/${docSegments.join('/')}`;
  const id = path
    .relative(paperRoot, path.dirname(filePath))
    .split(path.sep)
    .join('/');

  return {
    type: 'document',
    id,
    basename,
    label: title.replace(/\s+\{#[^}]+\}\s*$/, ''),
    shortLabel: (frontMatter.sidebar_label || title.split(':', 1)[0]).replace(
      /\s+\{#[^}]+\}\s*$/,
      '',
    ),
    displayTitle,
    shortName,
    subtitle,
    url,
    position: Number.parseFloat(frontMatter.sidebar_position) || Number.POSITIVE_INFINITY,
    target: `./${relativePath.split(path.sep).join('/')}`,
    meta: parsePaperMetadata(source, frontMatter),
  };
}

function compareEntries(left, right) {
  return (
    left.position - right.position ||
    left.label.localeCompare(right.label, 'zh-Hans-CN')
  );
}

async function readDirectory(directory) {
  const category = await readCategory(directory);
  const entries = await readdir(directory, {withFileTypes: true});
  const children = [];

  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name === 'photo') {
      continue;
    }

    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      const child = await readDirectory(entryPath);
      if (child.children.length > 0) {
        children.push(child);
      }
    } else if (entry.isFile() && entry.name.endsWith('.md')) {
      children.push(await readDocument(entryPath));
    }
  }

  children.sort(compareEntries);
  if (
    !category.explicit &&
    children.some((child) => child.type === 'document') &&
    (children.length !== 1 ||
      children[0].type !== 'document' ||
      children[0].basename !== path.basename(directory))
  ) {
    throw new Error(
      `Leaf paper directory ${path.relative(repositoryRoot, directory)} must contain one same-named Markdown file or define _category_.json.`,
    );
  }
  if (
    !category.explicit &&
    children.length === 1 &&
    children[0].type === 'document'
  ) {
    category.position = children[0].position;
  }
  return {type: 'category', ...category, children};
}

function renderEntry(entry, depth) {
  const indentation = '  '.repeat(depth);
  if (entry.type === 'document') {
    return [
      `${indentation}- [${markdownLabel(entry.shortLabel)}](${entry.target})`,
    ];
  }

  const isPaperStorageDirectory =
    !entry.explicit &&
    entry.children.length > 0 &&
    entry.children.every((child) => child.type === 'document');
  if (isPaperStorageDirectory) {
    return entry.children.flatMap((child) => renderEntry(child, depth));
  }

  const lines = [`${indentation}- **${markdownLabel(entry.label)}**`];
  for (const child of entry.children) {
    lines.push(...renderEntry(child, depth + 1));
  }
  return lines;
}

function isPaperStorageDir(entry) {
  return (
    entry.type === 'category' &&
    !entry.explicit &&
    entry.children.length > 0 &&
    entry.children.every((child) => child.type === 'document')
  );
}

function collectDocuments(entry, categoryPath, out) {
  if (entry.type === 'document') {
    out.push({doc: entry, categoryPath});
    return;
  }
  if (isPaperStorageDir(entry)) {
    for (const child of entry.children) {
      collectDocuments(child, categoryPath, out);
    }
    return;
  }
  const nextPath = [...categoryPath, entry.label];
  for (const child of entry.children) {
    collectDocuments(child, nextPath, out);
  }
}

function buildGroupPlan(rootChildren) {
  // Determine Level-1 primary tabs and Level-2 sub-tabs from category tree.
  // - If a top-level category has >= 2 explicit child categories and every child
  //   itself contains >= 2 explicit sub-categories (e.g. 大模型 -> 模型 / 系统),
  //   promote each level-2 category to a primary tab ("大模型 · 模型", "大模型 · 系统").
  // - If a top-level category has only 1 explicit child category whose children
  //   are directly papers (e.g. 系统 -> 形式化验证), collapse into "系统 · 形式化验证"
  //   with no redundant sub-tabs.
  // - Otherwise keep the top-level category as a primary tab (e.g. 具身智能) and
  //   join remaining category segments as sub-tabs.
  const topBlocks = [];
  for (const top of rootChildren) {
    if (top.type !== 'category') continue;
    const explicitChildren = top.children.filter(
      (c) => c.type === 'category' && !isPaperStorageDir(c),
    );
    const shouldSplitLevel2 =
      explicitChildren.length >= 2 &&
      explicitChildren.every((c) => {
        const grandChildren = c.children.filter(
          (g) => g.type === 'category' && !isPaperStorageDir(g),
        );
        return grandChildren.length >= 2;
      });

    const docsInTop = [];
    collectDocuments(top, [], docsInTop);

    if (shouldSplitLevel2) {
      const groups = explicitChildren.map((child) => {
        const childDocs = [];
        collectDocuments(child, [top.label], childDocs);
        const subGroups = [];
        const seen = new Set();
        for (const item of childDocs) {
          const sub = item.categoryPath.slice(2).join(' · ') || null;
          if (sub && !seen.has(sub)) {
            seen.add(sub);
            subGroups.push(sub);
          }
        }
        return {
          key: `${top.label} · ${child.label}`,
          topLabel: top.label,
          level2Label: child.label,
          subGroups,
          count: childDocs.length,
        };
      });
      topBlocks.push({totalCount: docsInTop.length, groups});
    } else if (
      explicitChildren.length === 1 &&
      explicitChildren[0].children.every(
        (c) => c.type === 'document' || isPaperStorageDir(c),
      )
    ) {
      const only = explicitChildren[0];
      topBlocks.push({
        totalCount: docsInTop.length,
        groups: [
          {
            key: `${top.label} · ${only.label}`,
            topLabel: top.label,
            level2Label: only.label,
            subGroups: [],
            count: docsInTop.length,
          },
        ],
      });
    } else {
      const subGroups = [];
      const seen = new Set();
      for (const item of docsInTop) {
        const sub = item.categoryPath.slice(1).join(' · ') || null;
        if (sub && !seen.has(sub)) {
          seen.add(sub);
          subGroups.push(sub);
        }
      }
      topBlocks.push({
        totalCount: docsInTop.length,
        groups: [
          {
            key: top.label,
            topLabel: top.label,
            level2Label: null,
            subGroups,
            count: docsInTop.length,
          },
        ],
      });
    }
  }

  // Order top-level blocks by descending total paper count so major research
  // tracks appear first while preserving sibling order inside each top block.
  topBlocks.sort((a, b) => b.totalCount - a.totalCount);
  return topBlocks.flatMap((block) => block.groups);
}

function buildPapersData(rootChildren) {
  const groups = buildGroupPlan(rootChildren);
  const flatDocs = [];
  for (const child of rootChildren) {
    collectDocuments(child, [], flatDocs);
  }

  // Reading order follows the displayed primary-group order, then within each
  // group preserves the exact sidebar/category reading order from docs/paper/.
  const groupOrderMap = new Map(groups.map((g, idx) => [g.key, idx]));

  const records = flatDocs.map(({doc, categoryPath}, treeOrder) => {
    const matchedGroup =
      groups.find(
        (g) =>
          g.topLabel === categoryPath[0] &&
          (g.level2Label === null || g.level2Label === categoryPath[1]),
      ) || groups[0];

    const sliceStart = matchedGroup.level2Label ? 2 : 1;
    const subGroup = categoryPath.slice(sliceStart).join(' · ') || null;

    return {
      id: doc.id,
      treeOrder,
      groupOrder: groupOrderMap.get(matchedGroup.key) ?? 999,
      title: doc.displayTitle,
      shortName: doc.shortName,
      subtitle: doc.subtitle,
      url: doc.url,
      categoryPath,
      primaryGroup: matchedGroup.key,
      subGroup,
      venue: doc.meta.venue,
      venueType: doc.meta.venueType,
      year: doc.meta.year,
      sourceUrl: doc.meta.sourceUrl,
      sourceLabel: doc.meta.sourceLabel,
      authors: doc.meta.authors,
      institutions: doc.meta.institutions,
      rawInstitutions: doc.meta.rawInstitutions,
    };
  });

  records.sort((a, b) => a.groupOrder - b.groupOrder || a.treeOrder - b.treeOrder);

  const papers = records.map(({treeOrder, groupOrder, ...rest}, order) => ({
    order,
    ...rest,
  }));

  return {
    groups: groups.map(({key, subGroups, count}) => ({
      label: key,
      count,
      subGroups: subGroups.map((sub) => ({
        label: sub,
        count: papers.filter((p) => p.primaryGroup === key && p.subGroup === sub).length,
      })),
    })),
    papers,
  };
}

const tree = await readDirectory(paperRoot);
const lines = tree.children.flatMap((entry) => renderEntry(entry, 0));
const generatedBlock = [
  START_MARKER,
  lines.length > 0 ? lines.join('\n') : '_暂无论文导读。_',
  END_MARKER,
].join('\n');

const currentIndex = await readFile(indexPath, 'utf8');
const markerPattern = new RegExp(`${START_MARKER}[\\s\\S]*?${END_MARKER}`);

if (!markerPattern.test(currentIndex)) {
  throw new Error(`Missing paper index markers in ${indexPath}`);
}

const updatedIndex = currentIndex.replace(markerPattern, generatedBlock);
const generatedData = `${JSON.stringify(buildPapersData(tree.children), null, 2)}\n`;
let currentData = null;
try {
  currentData = await readFile(dataPath, 'utf8');
} catch (error) {
  if (error.code !== 'ENOENT') {
    throw error;
  }
}

if (checkOnly) {
  if (updatedIndex !== currentIndex || currentData !== generatedData) {
    console.error('Paper index is out of date. Run npm run update-paper-index.');
    process.exitCode = 1;
  } else {
    console.log('Paper index is up to date.');
  }
} else {
  let changed = false;
  if (updatedIndex !== currentIndex) {
    await writeFile(indexPath, updatedIndex);
    console.log('Updated docs/index.md from docs/paper/.');
    changed = true;
  }
  if (currentData !== generatedData) {
    await mkdir(path.dirname(dataPath), {recursive: true});
    await writeFile(dataPath, generatedData);
    console.log('Updated src/data/papers.json from docs/paper/.');
    changed = true;
  }
  if (!changed) {
    console.log('Paper index is already up to date.');
  }
}
