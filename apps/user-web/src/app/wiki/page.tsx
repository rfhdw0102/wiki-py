"use client";

import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  CitationPopover,
  type CitationPopoverAnchor,
  EmptyState,
  RequestState,
  StatusBadge,
  api,
  formatDateTime,
  formatLabel,
  type SourceSpan,
  type WikiCitation,
  type WikiPage,
  useApiResource
} from "@wiki-agent/web-ui";
import {
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useRef,
  useState
} from "react";
import { renderWikiCitationMarkers, wikiCitationEntries } from "./citations";
import { graphNeighbors } from "./graph-layout";
import { WikiGraphCanvas } from "./wiki-graph";

const READER_DEFAULT_WIDTH = 520;
const READER_MIN_WIDTH = 340;
const READER_WIDTH_KEY = "wiki-reader-width";

export default function WikiPageView() {
  const load = useCallback(() => api.getWikiGraph(), []);
  const { data: graph, error, loading, reload } = useApiResource(load);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [page, setPage] = useState<WikiPage | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const [pageLoading, setPageLoading] = useState(false);
  const [sourceNames, setSourceNames] = useState<Record<string, string>>({});
  const [contentMode, setContentMode] = useState<"rich" | "markdown">("rich");
  const [readerWidth, setReaderWidth] = useState<number | null>(null);
  const [readerResizing, setReaderResizing] = useState(false);
  const [activeCitation, setActiveCitation] = useState<{
    key: string;
    number: number;
    citation: WikiCitation;
    anchor: CitationPopoverAnchor;
  } | null>(null);
  const [citationSpan, setCitationSpan] = useState<SourceSpan | null>(null);
  const [citationLoading, setCitationLoading] = useState(false);
  const [citationError, setCitationError] = useState<string | null>(null);
  const spansCacheRef = useRef<Map<string, SourceSpan[]>>(new Map());
  const citationRequestRef = useRef(0);
  const layoutRef = useRef<HTMLDivElement>(null);
  const pageRequest = useRef(0);
  const requestedPath = useRef<string | null>(null);

  useEffect(() => {
    const saved = Number(window.localStorage.getItem(READER_WIDTH_KEY));
    if (Number.isFinite(saved) && saved >= READER_MIN_WIDTH) {
      setReaderWidth(saved);
    }
  }, []);

  function startReaderResize(event: ReactPointerEvent<HTMLDivElement>) {
    event.preventDefault();
    const container = layoutRef.current;
    if (!container) return;
    setReaderResizing(true);
    let latestWidth = readerWidth ?? READER_DEFAULT_WIDTH;
    function onMove(moveEvent: PointerEvent) {
      const rect = container?.getBoundingClientRect();
      if (!rect) return;
      const maxWidth = Math.max(READER_MIN_WIDTH, Math.round(rect.width - 240));
      const nextWidth = Math.max(
        READER_MIN_WIDTH,
        Math.min(maxWidth, Math.round(rect.right - moveEvent.clientX))
      );
      latestWidth = nextWidth;
      setReaderWidth(nextWidth);
    }
    function onUp() {
      setReaderResizing(false);
      window.localStorage.setItem(READER_WIDTH_KEY, String(latestWidth));
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    }
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }

  function resetReaderWidth() {
    setReaderWidth(null);
    window.localStorage.removeItem(READER_WIDTH_KEY);
  }

  const closeCitation = useCallback(() => {
    ++citationRequestRef.current;
    setActiveCitation(null);
    setCitationSpan(null);
    setCitationError(null);
    setCitationLoading(false);
  }, []);

  const openCitation = useCallback(
    async (
      entry: { key: string; number: number; citation: WikiCitation },
      anchor: CitationPopoverAnchor
    ) => {
      const request = ++citationRequestRef.current;
      setActiveCitation({ ...entry, anchor });
      setCitationError(null);
      const revisionId = entry.citation.source_revision_id;
      const cached = spansCacheRef.current.get(revisionId);
      if (cached) {
        setCitationSpan(cached.find((item) => item.id === entry.citation.span_id) ?? null);
        setCitationLoading(false);
        return;
      }
      setCitationSpan(null);
      setCitationLoading(true);
      try {
        const spans = await api.listSourceSpans(revisionId);
        spansCacheRef.current.set(revisionId, spans);
        if (request === citationRequestRef.current) {
          setCitationSpan(spans.find((item) => item.id === entry.citation.span_id) ?? null);
        }
      } catch (cause) {
        if (request === citationRequestRef.current) {
          setCitationError(cause instanceof Error ? cause.message : "无法读取引用原文。");
        }
      } finally {
        if (request === citationRequestRef.current) {
          setCitationLoading(false);
        }
      }
    },
    []
  );

  const closePage = useCallback(() => {
    ++pageRequest.current;
    closeCitation();
    setSelectedPath(null);
    setPage(null);
    setPageError(null);
    setSourceNames({});
    setPageLoading(false);
  }, [closeCitation]);

  const selectPage = useCallback(async (path: string) => {
    const request = ++pageRequest.current;
    closeCitation();
    setSelectedPath(path);
    setContentMode("rich");
    setPage(null);
    setPageError(null);
    setSourceNames({});
    setPageLoading(true);
    try {
      const loaded = await api.readWikiPage(path);
      if (request === pageRequest.current) setPage(loaded);
      if (Object.keys(loaded.metadata.citations).length) {
        try {
          const sourceList = await api.listSources();
          const revisionIds = [...new Set(
            Object.values(loaded.metadata.citations).map((citation) => citation.source_revision_id)
          )];
          const revisions = await Promise.all(
            revisionIds.map(async (revisionId) => ({
              revisionId,
              revision: await api.getSourceRevision(revisionId)
            }))
          );
          if (request === pageRequest.current) {
            setSourceNames(Object.fromEntries(revisions.flatMap(({ revisionId, revision }) => {
              const source = sourceList.find((item) => item.id === revision.source_id);
              return source ? [[revisionId, source.name]] : [];
            })));
          }
        } catch {
          // Ignore optional source name lookup failures; citation modal still works.
        }
      }
    } catch (cause) {
      if (request === pageRequest.current) {
        setPageError(cause instanceof Error ? cause.message : "无法加载知识页面。");
      }
    } finally {
      if (request === pageRequest.current) setPageLoading(false);
    }
  }, [closeCitation]);

  useEffect(() => {
    if (!graph) return;
    const path = new URLSearchParams(window.location.search).get("page");
    if (!path || path === requestedPath.current) return;
    requestedPath.current = path;
    void selectPage(path);
  }, [graph, selectPage]);

  useEffect(() => {
    if (!selectedPath) return;
    function onEscape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (activeCitation) closeCitation();
      else closePage();
    }
    document.addEventListener("keydown", onEscape);
    return () => document.removeEventListener("keydown", onEscape);
  }, [selectedPath, activeCitation, closeCitation, closePage]);

  return (
    <>
      <RequestState error={error} loading={loading && !graph} onRetry={reload} />
      {graph ? (
        <section className="wiki-workspace wiki-graph-workspace">
          {graph.nodes.length ? (
            <div
              className={`wiki-graph-layout${selectedPath ? " wiki-graph-layout-reading" : ""}`}
              data-reader-resizing={readerResizing}
              ref={layoutRef}
              style={
                readerWidth
                  ? ({ "--wiki-reader-width": `${readerWidth}px` } as CSSProperties)
                  : undefined
              }
            >
              <WikiGraphCanvas graph={graph} onOpen={(path) => void selectPage(path)}
                selectedPath={selectedPath} />
              {selectedPath ? (
                <aside aria-labelledby="wiki-reader-title" className="wiki-reader-panel">
                  <div
                    aria-label="拖动调整阅读面板宽度，双击恢复默认"
                    aria-orientation="vertical"
                    className="wiki-reader-resizer"
                    onDoubleClick={resetReaderWidth}
                    onPointerDown={startReaderResize}
                    role="separator"
                    title="拖动调整宽度，双击恢复默认"
                  />
                  <div className="wiki-reader-panel-head">
                    <div>
                      <span className="eyebrow">
                        知识 Wiki · {page ? formatLabel(page.metadata.type) : "页面"}
                      </span>
                      <h2 id="wiki-reader-title">{page?.metadata.title ?? "正在加载页面…"}</h2>
                    </div>
                    <button aria-label="关闭知识页面" onClick={closePage} type="button">×</button>
                  </div>
                  <RequestState error={pageError} loading={pageLoading}
                    onRetry={() => void selectPage(selectedPath)} />
                  {page ? (
                    <div className="wiki-reader-panel-body">
                      <div className="wiki-reader-meta">
                        <StatusBadge tone="positive">{formatLabel(page.metadata.status)}</StatusBadge>
                        <span>更新于 {formatDateTime(page.metadata.updated)}</span>
                        {Object.keys(page.metadata.citations).length
                          ? <span>{Object.keys(page.metadata.citations).length} 条引用</span>
                          : null}
                      </div>
                      <div className="wiki-reader-toolbar" role="group" aria-label="内容显示方式">
                        <button aria-pressed={contentMode === "rich"}
                          onClick={() => setContentMode("rich")} type="button">富文本</button>
                        <button aria-pressed={contentMode === "markdown"}
                          onClick={() => setContentMode("markdown")} type="button">Markdown</button>
                      </div>
                      {contentMode === "rich" ? (
                        <div className="wiki-rendered">
                          {(() => {
                            const entries = wikiCitationEntries(page.metadata.citations);
                            const entryByKey = new Map(entries.map((item) => [item.key, item]));
                            return (
                              <ReactMarkdown
                                components={{
                                  a: ({ href, children, ...props }) => {
                                    if (href?.startsWith("#wiki-citation-")) {
                                      const key = href.slice("#wiki-citation-".length);
                                      const entry = entryByKey.get(key);
                                      return (
                                        <button
                                          aria-label={`查看引用 ${entry?.number ?? children} 原文`}
                                          className="answer-citation wiki-citation-button"
                                          onClick={(event) => {
                                            if (!entry) return;
                                            const rect = event.currentTarget.getBoundingClientRect();
                                            void openCitation(entry, {
                                              top: rect.top,
                                              bottom: rect.bottom,
                                              left: rect.left,
                                              right: rect.right
                                            });
                                          }}
                                          title={entry?.citation.label || "点击查看原文"}
                                          type="button"
                                        >
                                          {entry?.number ?? children}
                                        </button>
                                      );
                                    }
                                    return <a href={href} {...props}>{children}</a>;
                                  }
                                }}
                                remarkPlugins={[remarkGfm]}
                              >
                                {renderWikiCitationMarkers(page.body, entries)}
                              </ReactMarkdown>
                            );
                          })()}
                        </div>
                      ) : (
                        <pre className="wiki-markdown-source"><code>{page.body}</code></pre>
                      )}
                      {graphNeighbors(graph, selectedPath).length ? (
                        <div className="wiki-reader-related">
                          <strong>关联页面</strong>
                          <div>
                            {graphNeighbors(graph, selectedPath).map((node) => (
                              <button key={node.path} onClick={() => void selectPage(node.path)}
                                type="button">{node.title}</button>
                            ))}
                          </div>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </aside>
              ) : null}
            </div>
          ) : (
            <EmptyState title="还没有知识页面"
              description="导入第一份原件，系统处理完成后会自动生成 Wiki 页面。" />
          )}
        </section>
      ) : null}
      {activeCitation ? (
        <CitationPopover
          anchor={activeCitation.anchor}
          copyText={citationSpan?.content}
          error={citationError}
          loading={citationLoading}
          onClose={closeCitation}
          onRetry={() => void openCitation(activeCitation, activeCitation.anchor)}
          title={
            sourceNames[activeCitation.citation.source_revision_id]
              ?? activeCitation.citation.label
              ?? `引用 ${activeCitation.number}`
          }
        >
          {citationSpan ? (
            <div className="citation-popover-markdown wiki-rendered">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{citationSpan.content}</ReactMarkdown>
            </div>
          ) : (
            <p className="citation-popover-status">未找到对应的原文片段。</p>
          )}
        </CitationPopover>
      ) : null}
    </>
  );
}
