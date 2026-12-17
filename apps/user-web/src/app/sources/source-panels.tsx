"use client";

import Link from "next/link";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  RequestState,
  StatusBadge,
  api,
  formatDateTime,
  formatLabel,
  type Source,
  type SourceSpan
} from "@wiki-agent/web-ui";
import { type ReactNode, useEffect, useState } from "react";
import { canRetrySource, type SourceProcessingStatus } from "../wiki/source-processing";
import { sourceMarkdown } from "./source-preview";

export function SourceItem({
  source,
  status,
  selected,
  checked,
  retrying,
  busy,
  error,
  onOpen,
  onCheck,
  onRetry,
  onDelete,
  onRename,
  titleEditor
}: {
  source: Source;
  status: SourceProcessingStatus;
  selected: boolean;
  checked: boolean;
  retrying: boolean;
  busy: boolean;
  error: string | null;
  onOpen: () => void;
  onCheck: () => void;
  onRetry: () => void;
  onDelete: () => void;
  onRename: () => void;
  titleEditor: ReactNode;
}) {
  const [downloading, setDownloading] = useState(false);

  async function downloadSource() {
    if (!source.current_revision_id || downloading) return;
    setDownloading(true);
    try {
      const blob = await api.readSourceContent(source.current_revision_id);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = source.name;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } finally {
      setDownloading(false);
    }
  }

  return (
    <article
      aria-label={`查看原件：${source.name}`}
      className={`source-item${selected ? " source-item-selected" : ""}`}
      onClick={(event) => {
        if ((event.target as HTMLElement).closest("button, a, input, label")) return;
        onOpen();
      }}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return;
        event.preventDefault();
        onOpen();
      }}
      role="button"
      tabIndex={0}
    >
      <label className="source-item-selection">
        <input
          aria-label={`选择来源：${source.name}`}
          checked={checked}
          disabled={busy}
          onChange={onCheck}
          type="checkbox"
        />
        <span className="source-kind" aria-hidden="true">
          {source.kind === "website" ? "网" : "文"}
        </span>
      </label>
      <div>
        {titleEditor || (
          <button
            aria-label={`修改文件名：${source.name}`}
            className="source-name-title"
            disabled={busy}
            onClick={(event) => {
              event.stopPropagation();
              onRename();
            }}
            title="点击文件名修改，Enter 保存，Esc 取消"
            type="button"
          >
            {source.name}
          </button>
        )}
        <span>{formatLabel(source.kind)} · {formatDateTime(source.created_at)}</span>
      </div>
      <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
      {status.tone !== "positive" ? (
        <p
          className={`source-status-detail${status.tone === "danger" ? " source-status-danger" : ""}`}
          role={status.tone === "danger" ? "alert" : undefined}
        >
          {status.detail}
          {status.action ? (
            <>
              {" "}
              <Link href={status.action.href} onClick={(event) => event.stopPropagation()}>
                {status.action.label}
              </Link>
            </>
          ) : null}
        </p>
      ) : null}
      <div className="source-item-actions">
        {canRetrySource(status, source) ? (
          <button
            disabled={busy}
            onClick={(event) => {
              event.stopPropagation();
              onRetry();
            }}
            type="button"
          >
            {retrying ? "提交中…" : status.label === "未编译" ? "编译" : "重试"}
          </button>
        ) : null}
        <button
          className="source-item-delete"
          disabled={busy}
          onClick={(event) => {
            event.stopPropagation();
            onDelete();
          }}
          type="button"
        >
          删除
        </button>
        {source.current_revision_id ? (
          <button
            aria-label={`下载原件：${source.name}`}
            className="source-item-download"
            disabled={busy || downloading}
            onClick={(event) => {
              event.stopPropagation();
              void downloadSource();
            }}
            title="下载原件"
            type="button"
          >
            <svg aria-hidden="true" fill="none" height="14" viewBox="0 0 16 16" width="14">
              <path
                d="M8 2.5v7.5m0 0L5.25 7.25M8 10l2.75-2.75M2.75 11.75v.75a1 1 0 0 0 1 1h8.5a1 1 0 0 0 1-1v-.75"
                stroke="currentColor"
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="1.5"
              />
            </svg>
          </button>
        ) : null}
      </div>
      {error ? <p className="source-status-detail source-status-danger" role="alert">{error}</p> : null}
    </article>
  );
}

export function SourcePreview({
  source,
  revisionId,
  spanId,
  busy,
  onRename,
  titleEditor
}: {
  source: Source | null;
  revisionId: string | null;
  spanId: string | null;
  busy: boolean;
  onRename: (source: Source) => void;
  titleEditor: ReactNode;
}) {
  const [preview, setPreview] = useState<{
    url: string;
    text: string | null;
    spans: SourceSpan[];
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [contentMode, setContentMode] = useState<"rich" | "markdown">("rich");
  const citedSpan = preview?.spans.find((span) => span.id === spanId) ?? null;

  useEffect(() => {
    setPreview(null);
    setError(null);
    setContentMode("rich");
    if (!source || (!revisionId && !source.current_revision_id)) {
      setLoading(false);
      return;
    }
    const selectedSource = source;
    const selectedRevision = revisionId ?? source.current_revision_id;
    if (!selectedRevision) return;
    let cancelled = false;
    let objectUrl: string | null = null;
    setLoading(true);
    async function load(revision: string) {
      try {
        const [blob, spans] = await Promise.all([
          api.readSourceContent(revision),
          api.listSourceSpans(revision)
        ]);
        if (cancelled) return;
        const isText = ["text", "markdown", "html", "website"].includes(selectedSource.kind);
        const text =
          selectedSource.kind === "website" && !spans.length
            ? await (await api.readWebsitePreview(revision)).text()
            : isText
              ? await blob.text()
              : null;
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setPreview({
          url: objectUrl,
          text,
          spans
        });
      } catch (cause) {
        if (!cancelled) setError(cause instanceof Error ? cause.message : "无法读取原件。");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load(selectedRevision);
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [source?.id, source?.current_revision_id, source?.kind, revisionId, retry]);

  if (!source) {
    return <div className="source-preview-empty">选择左侧原件，即可查看文件内容。</div>;
  }

  return (
    <div className="source-preview">
      <div className="wiki-main-head">
        <div>
          {titleEditor || (
            <button
              aria-label={`修改文件名：${source.name}`}
              className="source-name-title"
              disabled={busy}
              onClick={() => onRename(source)}
              title="点击文件名修改"
              type="button"
            >
              {source.name}
            </button>
          )}
          <span>{formatLabel(source.kind)} · {revisionId ? "引用版本" : "原件预览"}</span>
        </div>
        <div className="source-preview-actions">
          {preview ? (
            <div className="wiki-reader-toolbar source-preview-mode-switch" role="group" aria-label="原件内容显示方式">
              <button
                aria-pressed={contentMode === "rich"}
                onClick={() => setContentMode("rich")}
                type="button"
              >
                富文本
              </button>
              <button
                aria-pressed={contentMode === "markdown"}
                onClick={() => setContentMode("markdown")}
                type="button"
              >
                Markdown
              </button>
            </div>
          ) : null}
        </div>
      </div>
      {!revisionId && !source.current_revision_id ? (
        <p className="source-preview-message">该来源暂无可查看的原件版本。</p>
      ) : (
        <>
          <RequestState error={error} loading={loading} onRetry={() => setRetry((value) => value + 1)} />
          {preview ? (
            <>
              {spanId ? (
                <section className="source-citation-focus" aria-label="引用的原文片段">
                  <strong>
                    {citedSpan ? `引用原文 · 片段 ${citedSpan.ordinal + 1}` : "未找到对应的原文片段"}
                  </strong>
                  {citedSpan ? (
                    <div className="wiki-rendered">
                      <ReactMarkdown remarkPlugins={[remarkGfm]}>{citedSpan.content}</ReactMarkdown>
                    </div>
                  ) : (
                    <p>原件仍可在下方查看，但该引用片段已不存在。</p>
                  )}
                </section>
              ) : null}
              {contentMode === "markdown" ? (
                <pre className="wiki-markdown-source">
                  <code>{sourceMarkdown(preview)}</code>
                </pre>
              ) : sourceMarkdown(preview) ? (
                <div className="wiki-rendered source-preview-rich">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>{sourceMarkdown(preview)}</ReactMarkdown>
                </div>
              ) : source.kind === "pdf" ? (
                <iframe
                  className="source-preview-pdf"
                  src={preview.url}
                  title={`${source.name} 原件`}
                />
              ) : (
                <p className="source-preview-message">原件尚未解析出可预览文本，可下载查看完整文件。</p>
              )}
            </>
          ) : null}
        </>
      )}
    </div>
  );
}
