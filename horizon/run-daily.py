#!/usr/bin/env python3
"""Daily tech news collector & optional LLM briefing generator powered by Thysrael/Horizon.

Runs inside a Thysrael/Horizon uv environment:
  uv run --directory /path/to/Horizon python /path/to/repo/horizon/run-daily.py \
      --config horizon/config.json --output src/data/news.json

Modes:
  - AI mode (when HORIZON_API_KEY or OPENAI_API_KEY is set):
      Uses Horizon's SourceCollector to fetch live sources, then scores, deduplicates,
      and generates a Chinese briefing via any OpenAI-compatible LLM endpoint
      (configurable with HORIZON_BASE_URL and HORIZON_MODEL).
  - Free fallback mode (when no API key is set):
      Uses Horizon's SourceCollector to fetch, rank, balance, and normalize the top
      15 tech stories directly into src/data/news.json at zero cost.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import re
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from rich.console import Console

# Imported from the Thysrael/Horizon repository (current working directory / uv env)
from src.cli.icons import get_icons
from src.models import Config
from src.scrapers.collector import SourceCollector

CST = timezone(timedelta(hours=8))

SYSTEM_PROMPT = """你是科技与 AI 系统领域的资深编辑，负责把 Horizon 抓取的原始科技资讯整理成高信噪比中文每日简报。
严格要求：
1. 仅基于提供的原始标题、来源和正文摘录总结，严禁编造事实或数字。
2. 过滤掉水帖、纯祝福帖、与科技/AI/安全/工程/产业无关的内容，并对同一事件跨源去重。
3. 精选 12–16 条最具价值的内容，按发布日期由新到旧作为第一排序键、评分由高到低作为第二排序键，并归入三个栏目之一：
   - "AI 与系统工程"（AI 框架、推理/训练系统、底层工程博客、大模型发布）
   - "科技与产业"（科技大厂动态、芯片算力、安全事件、政策与行业趋势）
   - "开源热点"（GitHub Trending 热门仓库、Show HN 实用工具）
4. 输出严格合法的 JSON 对象，结构如下：
{
  "overview": "用 2–3 句简洁中文概括今天科技圈最核心的主线",
  "items": [
    {
      "id": "简短英文 slug",
      "profile": "tech-blog 或 tech-news",
      "section": "AI 与系统工程 | 科技与产业 | 开源热点",
      "score": 8.8,
      "titleZh": "凝练准确的中文标题",
      "titleOrig": "原始标题（GitHub 仓库可附星标信息）",
      "source": "来源名（如 vLLM Blog / Hacker News · 166 pts / GitHub Trending / The Verge）",
      "publishedAt": "YYYY-MM-DD",
      "url": "原文 URL（必须原样保留）",
      "summary": "2 句左右精准中文摘要，讲清发生了什么及为什么值得关注",
      "tags": ["标签1", "标签2", "标签3"]
    }
  ]
}"""


def clean_text(text: str, limit: int = 240) -> str:
    text = re.sub(r"\s+", " ", (text or "")).strip()
    if len(text) <= limit:
        return text
    return text[: limit - 1].rstrip(" ,.;:") + "…"


def slugify(text: str, fallback: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return (s[:48] or fallback)


def source_label(item: dict[str, Any]) -> str:
    meta = item.get("metadata") or {}
    stype = str(item.get("source_type") or "")
    if stype == "github":
        return "GitHub Trending"
    if stype == "hackernews":
        score = meta.get("score")
        return f"Hacker News · {score} pts" if score else "Hacker News"
    return str(meta.get("feed_name") or meta.get("source_name") or stype or "RSS")


def infer_section(item: dict[str, Any]) -> str:
    stype = str(item.get("source_type") or "")
    meta = item.get("metadata") or {}
    feed = str(meta.get("feed_name") or "").lower()
    title = str(item.get("title") or "").lower()
    if stype == "github" or title.startswith("show hn:"):
        return "开源热点"
    if any(k in feed for k in ("vllm", "hugging face", "nvidia", "simon willison", "openai")):
        return "AI 与系统工程"
    return "科技与产业"


def heuristic_score(item: dict[str, Any]) -> float:
    meta = item.get("metadata") or {}
    stype = str(item.get("source_type") or "")
    feed = str(meta.get("feed_name") or "").lower()
    content = str(item.get("content") or "")
    if "vllm" in feed or "openai" in feed or "hugging face" in feed:
        return 8.9
    if stype == "hackernews":
        pts = float(meta.get("score") or 100)
        return round(min(9.4, 7.6 + min(pts, 900) / 500.0), 1)
    if stype == "github":
        m = re.search(r"([\d,]+)\s+stars today", content)
        today = int(m.group(1).replace(",", "")) if m else 150
        return round(min(9.1, 7.7 + min(today, 1500) / 1100.0), 1)
    return 8.1


def build_free_briefing(raw_items: list[dict[str, Any]], now_cst: datetime) -> dict[str, Any]:
    # Deduplicate by URL and drop obvious non-tech noise
    seen: set[str] = set()
    candidates: list[dict[str, Any]] = []
    skip_patterns = ("happy new year", "pornography", "mercedez", "mercedes-amg", "year in art")
    for it in raw_items:
        url = str(it.get("url") or "").strip()
        title = str(it.get("title") or "").strip()
        if not url or not title or url in seen:
            continue
        if any(p in title.lower() for p in skip_patterns):
            continue
        seen.add(url)
        it["_section"] = infer_section(it)
        it["_score"] = heuristic_score(it)
        candidates.append(it)

    # Balance across the 3 sections (up to 5 each, max 15 total)
    buckets: dict[str, list[dict[str, Any]]] = {
        "AI 与系统工程": [],
        "科技与产业": [],
        "开源热点": [],
    }
    for it in sorted(candidates, key=lambda x: (x["_score"], str(x.get("published_at") or "")), reverse=True):
        sec = it["_section"]
        if len(buckets[sec]) < 5:
            buckets[sec].append(it)

    ordered = buckets["AI 与系统工程"] + buckets["科技与产业"] + buckets["开源热点"]
    sources = sorted({source_label(i).split(" · ")[0] for i in ordered})

    items_out = []
    for idx, it in enumerate(ordered, 1):
        meta = it.get("metadata") or {}
        title = str(it.get("title") or "")
        src = source_label(it)
        pub = str(it.get("published_at") or now_cst.strftime("%Y-%m-%d"))[:10]
        content = str(it.get("content") or "")
        desc = ""
        if it.get("source_type") == "github":
            m_desc = re.search(r"Description:\s*(.+?)\s*Programming language:", content)
            m_stars = re.search(r"Total stars:\s*([\d,]+)\s+([\d,]+)\s+stars today", content)
            desc = m_desc.group(1).strip() if m_desc else clean_text(content, 200)
            if m_stars:
                title_orig = f"{title} ({m_stars.group(1)} ★ · +{m_stars.group(2)} today)"
            else:
                title_orig = title
        else:
            title_orig = title
            desc = clean_text(content, 220) or f"来自 {src} 的热门科技资讯，点击标题查看原文与社区讨论。"

        lang = meta.get("language")
        tags = [t for t in [it["_section"], lang, src.split(" · ")[0]] if t][:3]
        items_out.append(
            {
                "id": slugify(title, f"item-{idx}"),
                "profile": "tech-blog" if it["_section"] == "AI 与系统工程" else "tech-news",
                "section": it["_section"],
                "score": it["_score"],
                "titleZh": title,
                "titleOrig": title_orig,
                "source": src,
                "publishedAt": pub,
                "url": str(it.get("url") or "#"),
                "summary": desc,
                "tags": tags,
            }
        )

    items_out.sort(
        key=lambda x: (str(x.get("publishedAt") or ""), float(x.get("score") or 0)),
        reverse=True,
    )

    return {
        "generatedAt": now_cst.isoformat(timespec="seconds"),
        "date": now_cst.strftime("%Y-%m-%d"),
        "engine": "Thysrael/Horizon v2.1.0",
        "stats": {
            "scanned": len(raw_items),
            "selected": len(items_out),
            "sources": sources,
        },
        "overview": (
            f"今日共从 {', '.join(sources)} 扫描 {len(raw_items)} 条一手科技动态，"
            f"筛选保留 {len(items_out)} 条高热度内容（当前为免 API Key 自动抓取模式；"
            "配置 HORIZON_API_KEY 后将自动开启中文 AI 深度摘要与跨源去重）。"
        ),
        "items": items_out,
    }


def build_ai_briefing(
    raw_items: list[dict[str, Any]],
    now_cst: datetime,
    api_key: str,
    base_url: str | None,
    model: str,
) -> dict[str, Any]:
    from openai import OpenAI

    client_kwargs: dict[str, Any] = {"api_key": api_key}
    if base_url:
        client_kwargs["base_url"] = base_url
    client = OpenAI(**client_kwargs)

    compact_payload = []
    for idx, it in enumerate(raw_items[:45], 1):
        compact_payload.append(
            {
                "idx": idx,
                "source": source_label(it),
                "publishedAt": str(it.get("published_at") or now_cst.strftime("%Y-%m-%d"))[:10],
                "title": str(it.get("title") or ""),
                "url": str(it.get("url") or ""),
                "excerpt": clean_text(str(it.get("content") or ""), 380),
            }
        )

    resp = client.chat.completions.create(
        model=model,
        temperature=0.3,
        response_format={"type": "json_object"},
        messages=[
            {"role": "system", "content": SYSTEM_PROMPT},
            {
                "role": "user",
                "content": (
                    f"今天是 {now_cst.strftime('%Y-%m-%d')}，以下是 Horizon 刚抓取的 "
                    f"{len(compact_payload)} 条原始科技资讯，请筛选并输出 JSON：\n\n"
                    + json.dumps(compact_payload, ensure_ascii=False)
                ),
            },
        ],
    )

    text = resp.choices[0].message.content or "{}"
    parsed = json.loads(text)
    items = parsed.get("items") or []
    if not items:
        raise RuntimeError("LLM returned empty items list")

    items.sort(
        key=lambda x: (str(x.get("publishedAt") or ""), float(x.get("score") or 0)),
        reverse=True,
    )

    sources = sorted({str(i.get("source") or "").split(" · ")[0] for i in items if i.get("source")})
    return {
        "generatedAt": now_cst.isoformat(timespec="seconds"),
        "date": now_cst.strftime("%Y-%m-%d"),
        "engine": "Thysrael/Horizon v2.1.0",
        "stats": {
            "scanned": len(raw_items),
            "selected": len(items),
            "sources": sources,
        },
        "overview": str(parsed.get("overview") or ""),
        "items": items,
    }


async def run(config_path: Path, output_path: Path, hours: int) -> None:
    config = Config.model_validate(json.loads(config_path.read_text(encoding="utf-8")))
    console = Console(stderr=True)
    collector = SourceCollector(config, console, get_icons("emoji"))

    now_utc = datetime.now(timezone.utc)
    now_cst = now_utc.astimezone(CST)
    since = now_utc - timedelta(hours=hours)

    report = await collector.fetch(since)
    raw_items = [it.model_dump(mode="json") for it in report.items]
    if not raw_items:
        console.print("[yellow]No items scraped; keeping existing news.json unchanged.[/yellow]")
        return

    api_key = (os.environ.get("HORIZON_API_KEY") or os.environ.get("OPENAI_API_KEY") or "").strip()
    base_url = (os.environ.get("HORIZON_BASE_URL") or "").strip() or None
    model = (os.environ.get("HORIZON_MODEL") or config.ai.model or "gpt-4.1-mini").strip()

    if api_key:
        console.print(f"[green]Running AI briefing mode with model={model}...[/green]")
        try:
            briefing = build_ai_briefing(raw_items, now_cst, api_key, base_url, model)
        except Exception as exc:
            console.print(f"[yellow]AI mode failed ({exc}); falling back to free mode.[/yellow]")
            briefing = build_free_briefing(raw_items, now_cst)
    else:
        console.print("[cyan]No HORIZON_API_KEY/OPENAI_API_KEY set; running free Horizon scraper mode...[/cyan]")
        briefing = build_free_briefing(raw_items, now_cst)

    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps(briefing, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    console.print(
        f"[bold green]Wrote {len(briefing['items'])} items (from {len(raw_items)} raw) -> {output_path}[/bold green]"
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Run daily Horizon tech briefing update.")
    parser.add_argument("--config", required=True, type=Path, help="Path to horizon/config.json")
    parser.add_argument("--output", required=True, type=Path, help="Output path for src/data/news.json")
    parser.add_argument("--hours", type=int, default=72, help="Lookback window in hours")
    args = parser.parse_args()
    asyncio.run(run(args.config.resolve(), args.output.resolve(), args.hours))


if __name__ == "__main__":
    main()
