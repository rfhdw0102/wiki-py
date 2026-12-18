"use client";

import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  CitationPopover,
  type CitationPopoverAnchor,
  api,
  type WikiQuestionResponse
} from "@wiki-agent/web-ui";
import { useCallback, useRef, useState } from "react";

type Evidence = WikiQuestionResponse["evidence"][number];
type MarkdownNode = {
  type: string;
  value?: string;
  children?: MarkdownNode[];
};

type ReferenceEntry = {
  item: Evidence;
  number: number;
  key: string;
};

type PreviewContent = {
  title: string;
  body: string;
};

function isWikiDocument(id: string): boolean {
  return /^(?:sources|entities|concepts|pending)\/[^/\\]+\.md$/.test(id);
}

function citeEvidence(entries: ReadonlyMap<string, ReferenceEntry>) {
  return () => (tree: MarkdownNode) => {
    function visit(node: MarkdownNode) {
      if (!node.children || ["link", "linkReference", "footnoteDefinition"].includes(node.type)) {
        return;
      }
      node.children = node.children.flatMap((child) => {
        if (child.type !== "text" || !child.value) {
          visit(child);
          return [child];
        }
        const parts = child.value.split(/(\[\^[^\]\r\n]+\])/g);
        return parts.filter(Boolean).map((part) => {
          const entry = part.startsWith("[^") && part.endsWith("]")
            ? entries.get(part.slice(2, -1)) : undefined;
          return entry ? {
            type: "link",
            url: `#answer-citation-${entry.number}`,
            data: { hProperties: { className: ["answer-citation"] } },
            children: [{ type: "text", value: String(entry.number) }]
          } : { type: "text", value: part };
        });
      });
    }
    visit(tree);
  };
}

export function AnswerMessage({
  answer,
  copied,
  onCopy
}: {
  answer: WikiQuestionResponse;
  copied: boolean;
  onCopy: () => void;
}) {
  const evidenceById = new Map(answer.evidence.map((item) => [item.document_id, item]));
  const references: ReferenceEntry[] = [...new Set(answer.citations)].flatMap((id, index) => {
    const item = evidenceById.get(id);
    return item ? [{ item, number: index + 1, key: id }] : [];
  });
  const entryById = new Map(references.map((entry) => [entry.key, entry]));
  const entryByNumber = new Map(references.map((entry) => [entry.number, entry]));

  const [activePopover, setActivePopover] = useState<{
    entry: ReferenceEntry;
    anchor: CitationPopoverAnchor;
  } | null>(null);
  const [preview, setPreview] = useState<PreviewContent | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const previewCacheRef = useRef<Map<string, PreviewContent>>(new Map());
  const previewRequestRef = useRef(0);

  const closePopover = useCallback(() => {
    ++previewRequestRef.current;
    setActivePopover(null);
    setPreview(null);
    setPreviewError(null);
    setPreviewLoading(false);
  }, []);

  const openPopover = useCallback(async (entry: ReferenceEntry, anchor: CitationPopoverAnchor) => {
    const request = ++previewRequestRef.current;
    setActivePopover({ entry, anchor });
    setPreviewError(null);
    const cached = previewCacheRef.current.get(entry.key);
    if (cached) {
      setPreview(cached);
      setPreviewLoading(false);
      return;
    }
    setPreview(null);
    setPreviewLoading(true);
    try {
      const { document_id: id, metadata } = entry.item;
      let loaded: PreviewContent;
      if (id.startsWith("raw:")) {
        const revisionId = typeof metadata.source_revision_id === "string" ? metadata.source_revision_id : "";
        const spanId = typeof metadata.span_id === "string" ? metadata.span_id : "";
        const spans = revisionId ? await api.listSourceSpans(revisionId) : [];
        const span = spans.find((item) => item.id === spanId);
        const sourceName =
          typeof metadata.source_name === "string" && metadata.source_name
            ? metadata.source_name
            : "原始资料";
        loaded = {
          title: sourceName,
          body: span?.content ?? "未找到对应的原文片段。"
        };
      } else if (isWikiDocument(id)) {
        const page = await api.readWikiPage(id);
        loaded = {
          title: page.metadata.title,
          body: page.body
        };
      } else {
        loaded = {
          title: typeof metadata.title === "string" ? metadata.title : id,
          body: "暂无可预览的详细内容。"
        };
      }
      previewCacheRef.current.set(entry.key, loaded);
      if (request === previewRequestRef.current) {
        setPreview(loaded);
      }
    } catch (cause) {
      if (request === previewRequestRef.current) {
        setPreviewError(cause instanceof Error ? cause.message : "无法读取引用内容。");
      }
    } finally {
      if (request === previewRequestRef.current) {
        setPreviewLoading(false);
      }
    }
  }, []);

  const clarification = Boolean(answer.clarification_question);
  const noEvidence = answer.insufficient_evidence && !clarification;
  const legacyFallback = noEvidence
    && answer.answer === "No supporting evidence was found in the Wiki or enabled raw sources.";
  const body = legacyFallback ? "知识库中没有找到能支持这个问题的资料。" : answer.answer;

  return (
    <>
      <div className="assistant-answer wiki-rendered">
        <ReactMarkdown
          remarkPlugins={[remarkGfm, citeEvidence(entryById)]}
          skipHtml
          disallowedElements={["img"]}
          components={{
            a: ({ href, children }) => {
              if (href?.startsWith("#answer-citation-")) {
                const num = Number(href.slice("#answer-citation-".length));
                const entry = entryByNumber.get(num);
                if (entry) {
                  const title =
                    typeof entry.item.metadata.title === "string" && entry.item.metadata.title
                      ? entry.item.metadata.title
                      : typeof entry.item.metadata.source_name === "string" && entry.item.metadata.source_name
                        ? entry.item.metadata.source_name
                        : "点击查看引用原文";
                  return (
                    <button
                      aria-label={`查看引用 ${entry.number}`}
                      className="answer-citation wiki-citation-button"
                      onClick={(event) => {
                        const rect = event.currentTarget.getBoundingClientRect();
                        void openPopover(entry, {
                          top: rect.top,
                          bottom: rect.bottom,
                          left: rect.left,
                          right: rect.right
                        });
                      }}
                      title={title}
                      type="button"
                    >
                      {entry.number}
                    </button>
                  );
                }
              }
              return <>{children}</>;
            },
            table: ({ children }) => <div className="answer-table"><table>{children}</table></div>
          }}
        >{body}</ReactMarkdown>
      </div>
      <div className="assistant-message-actions">
        <button className="assistant-copy-button" onClick={onCopy} type="button">
          <svg aria-hidden="true" fill="none" height="14" viewBox="0 0 16 16" width="14">
            <rect height="9" rx="1.75" stroke="currentColor" strokeWidth="1.4" width="9" x="5.25" y="5.25" />
            <path d="M3.75 10.75h-.5a1.5 1.5 0 0 1-1.5-1.5v-6a1.5 1.5 0 0 1 1.5-1.5h6a1.5 1.5 0 0 1 1.5 1.5v.5" stroke="currentColor" strokeLinecap="round" strokeWidth="1.4" />
          </svg>
          <span>{copied ? "已复制" : "复制"}</span>
        </button>
      </div>
      {activePopover ? (
        <CitationPopover
          anchor={activePopover.anchor}
          copyText={preview?.body}
          error={previewError}
          loading={previewLoading}
          onClose={closePopover}
          onRetry={() => void openPopover(activePopover.entry, activePopover.anchor)}
          title={
            preview?.title
              ?? (typeof activePopover.entry.item.metadata.source_name === "string"
                ? activePopover.entry.item.metadata.source_name
                : typeof activePopover.entry.item.metadata.title === "string"
                  ? activePopover.entry.item.metadata.title
                  : `引用 ${activePopover.entry.number}`)
          }
        >
          {preview ? (
            <div className="citation-popover-markdown wiki-rendered">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{preview.body}</ReactMarkdown>
            </div>
          ) : null}
        </CitationPopover>
      ) : null}
    </>
  );
}
