"use client";

import {
  ApiError,
  EmptyState,
  RequestState,
  Section,
  StatusBadge,
  api,
  formatDateTime,
  formatLabel,
  type Draft,
  useApiResource
} from "@wiki-agent/web-ui";
import Link from "next/link";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { sourceRunRevisionIds } from "../wiki/source-processing";
import {
  cleanDraftTitle,
  draftCompilationRun,
  groupConflicts,
  openDrafts,
  parseDraftChange,
  reviewExplanationError,
  reviewFailureMessage,
  reviewReasons,
  summarizeDraftChanges
} from "./review";

export default function ConflictsPage() {
  const load = useCallback(async () => {
    const [drafts, runs, conflicts] = await Promise.all([
      api.listDrafts(), api.listRuns(), api.listConflicts()
    ]);
    return { drafts, runs, conflicts };
  }, []);
  const { data, error, loading, reload, setData } = useApiResource(load);
  const [reviewing, setReviewing] = useState<Draft | null>(null);
  const [decision, setDecision] = useState<"publish" | "reject">("publish");
  const [explanation, setExplanation] = useState("");
  const [saving, setSaving] = useState(false);
  const reviewInFlight = useRef(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ message: string; error: boolean } | null>(null);
  const [activeTab, setActiveTab] = useState<"drafts" | "conflicts">("drafts");
  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(null);
  const [previewMode, setPreviewMode] = useState<"rich" | "raw">("rich");

  useEffect(() => {
    if (!reviewing || saving) return;
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setReviewing(null);
    }
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [reviewing, saving]);

  function openReview(draft: Draft) {
    setReviewing(draft);
    setDecision("publish");
    setExplanation("");
    setReviewError(null);
    setNotice(null);
    setPreviewMode("rich");
    setSelectedFilePath(Object.keys(draft.files)[0] ?? null);
  }

  async function submitReview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!reviewing || reviewInFlight.current) return;
    const reason = explanation.trim();
    const validationError = reviewExplanationError(decision, reason);
    if (validationError) {
      setReviewError(validationError);
      return;
    }
    reviewInFlight.current = true;
    setSaving(true);
    setReviewError(null);
    try {
      if (decision === "publish") {
        const updated = await api.publishDraft(reviewing.id, reason);
        setData((current) => current ? {
          ...current,
          drafts: current.drafts.map((draft) => draft.id === updated.id ? updated : draft)
        } : current);
      } else {
        await api.rejectDraft(reviewing.id, reason);
        setData((current) => current ? {
          ...current,
          drafts: current.drafts.filter((draft) => draft.id !== reviewing.id)
        } : current);
      }
      setReviewing(null);
      reload();
    } catch (cause) {
      if (cause instanceof ApiError && decision === "reject" &&
          cause.detail === "Source deleted, but object cleanup failed") {
        setData((current) => current ? {
          ...current,
          drafts: current.drafts.filter((draft) => draft.id !== reviewing.id)
        } : current);
        setReviewing(null);
        setNotice({ message: reviewFailureMessage(cause.message), error: true });
      } else if (cause instanceof ApiError && cause.status === 503 &&
          cause.detail && typeof cause.detail === "object" &&
          "commit" in cause.detail) {
        setReviewing(null);
        setNotice({
          message: "草稿已发布，但搜索索引构建失败。请在模型设置中重建 Wiki 索引。",
          error: true
        });
      } else {
        setReviewError(cause instanceof Error
          ? reviewFailureMessage(cause.message)
          : "审核操作失败，请稍后重试。");
      }
      reload();
    } finally {
      reviewInFlight.current = false;
      setSaving(false);
    }
  }

  const pending = openDrafts(data?.drafts ?? []);
  const conflicts = groupConflicts(data?.conflicts ?? []);
  const reviewingRun = reviewing ? draftCompilationRun(reviewing, data?.runs ?? []) : undefined;
  const reviewingSourceCount = reviewingRun ? sourceRunRevisionIds(reviewingRun).length : 0;
  const reviewingBatch = reviewingRun?.input_json.batch === true || reviewingSourceCount > 1;
  const parsedChanges = useMemo(
    () =>
      reviewing
        ? Object.entries(reviewing.files).map(([path, content]) => parseDraftChange(path, content))
        : [],
    [reviewing]
  );
  const selectedChange =
    parsedChanges.find((item) => item.path === selectedFilePath) ?? parsedChanges[0] ?? null;
  const changeTitleByPath = useMemo(
    () => new Map(parsedChanges.map((item) => [item.path, item.title])),
    [parsedChanges]
  );
  return (
    <>
      {notice?.error ? (
        <div className="review-notice review-notice-error" role="alert">
          <span>{notice.message}</span>
          <button aria-label="关闭提示" onClick={() => setNotice(null)} type="button">×</button>
        </div>
      ) : null}
      <RequestState error={error} loading={loading && !data} onRetry={reload} />
      {!error && data ? (
        <div className="conflicts-workspace">
          <div className="conflicts-tabs" role="tablist" aria-label="审核与冲突视图">
            <button
              aria-selected={activeTab === "drafts"}
              className={activeTab === "drafts" ? "conflicts-tab conflicts-tab-active" : "conflicts-tab"}
              onClick={() => setActiveTab("drafts")}
              role="tab"
              type="button"
            >
              <span>待审核草稿</span>
              <em>{pending.length}</em>
            </button>
            <button
              aria-selected={activeTab === "conflicts"}
              className={activeTab === "conflicts" ? "conflicts-tab conflicts-tab-active" : "conflicts-tab"}
              onClick={() => setActiveTab("conflicts")}
              role="tab"
              type="button"
            >
              <span>已发布冲突</span>
              <em>{conflicts.length}</em>
            </button>
          </div>
          {activeTab === "drafts" ? (
            <Section
              subtitle="只显示你在当前 Wiki 中尚未决定的草稿；发布或拒绝前请先查看变更内容。"
              title="我的待审核草稿"
            >
              {pending.length === 0 ? (
                <EmptyState title="暂无待审核草稿" description="需要人工确认的编译结果会出现在这里。" />
              ) : (
                <div className="review-list">
                  {pending.map((draft) => {
                    const reasons = reviewReasons(draft, data.runs);
                    const run = draftCompilationRun(draft, data.runs);
                    const sourceCount = run ? sourceRunRevisionIds(run).length : 0;
                    return (
                      <article className="review-card" key={draft.id}>
                        <div className="review-card-head">
                          <div>
                            <strong>{cleanDraftTitle(draft.title)}</strong>
                            <small>
                              创建于 {formatDateTime(draft.created_at)} · {Object.keys(draft.files).length} 篇知识变更
                              {sourceCount ? ` · ${sourceCount} 份来源${run?.input_json.batch === true || sourceCount > 1 ? "（整批审核）" : ""}` : ""}
                            </small>
                          </div>
                          <StatusBadge tone="warning">待审核</StatusBadge>
                        </div>
                        <p>{reasons.length ? reasons.join(" · ") : "此草稿需要你确认后才能发布。"}</p>
                        <button className="button button-secondary" onClick={() => openReview(draft)} type="button">
                          查看并审核
                        </button>
                      </article>
                    );
                  })}
                </div>
              )}
            </Section>
          ) : (
            <Section
              subtitle="已发布但仍存在结论冲突的页面；草稿中的冲突请先在「待审核草稿」中审核。"
              title="已发布的待处理冲突"
            >
              {conflicts.length === 0 ? (
                <EmptyState title="暂无已发布的冲突页面" description="待审核草稿中的冲突不会在这里提前显示。" />
              ) : (
                <div className="review-list">
                  {conflicts.map((group) => (
                    <article className="review-card conflict-group" key={group.id}>
                      <div className="review-card-head">
                        <div>
                          <strong>{group.title}</strong>
                          <small>{group.conflicts.length} 个冲突页面 · {group.sources.length} 个相关来源 · 更新于 {formatDateTime(group.updated)}</small>
                        </div>
                        <StatusBadge tone="warning">{formatLabel("pending")}</StatusBadge>
                      </div>
                      {group.sources.length ? (
                        <div className="conflict-group-sources">
                          <span>相关来源</span>
                          <ul>{group.sources.map((path) => <li key={path}>
                            <Link href={`/wiki?path=${encodeURIComponent(path)}`}>{path}</Link>
                          </li>)}</ul>
                        </div>
                      ) : null}
                      <ul className="conflict-group-pages">
                        {group.conflicts.map((conflict) => <li key={conflict.path}>
                          <Link href={`/wiki?path=${encodeURIComponent(conflict.path)}`}>
                            {conflict.title}<small>{conflict.path}</small>
                          </Link>
                        </li>)}
                      </ul>
                    </article>
                  ))}
                </div>
              )}
            </Section>
          )}
        </div>
      ) : null}
      {reviewing ? (
        <div className="settings-modal-backdrop" role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !saving) setReviewing(null);
          }}>
          <section
            aria-labelledby="review-draft-title"
            aria-modal="true"
            className="settings-modal review-workbench"
            role="dialog"
          >
            <div className="review-workbench-head">
              <div>
                <h2 id="review-draft-title">{cleanDraftTitle(reviewing.title)}</h2>
                <p>
                  {summarizeDraftChanges(parsedChanges)}
                  {reviewingBatch ? ` · 本批次共 ${reviewingSourceCount} 份来源` : ""}
                </p>
              </div>
              <button aria-label="关闭审核窗口" className="review-close-button" disabled={saving}
                onClick={() => setReviewing(null)} type="button">×</button>
            </div>
            <div className="review-workbench-body">
              <aside className="review-file-nav" aria-label="变更页面列表">
                {parsedChanges.map((item) => {
                  const active = selectedChange?.path === item.path;
                  return (
                    <button
                      aria-current={active ? "page" : undefined}
                      className={active ? "review-file-item review-file-item-active" : "review-file-item"}
                      key={item.path}
                      onClick={() => setSelectedFilePath(item.path)}
                      type="button"
                    >
                      <span className="review-file-title">{item.title}</span>
                      <span className="review-file-meta">
                        <span className={`review-kind-pill review-kind-${item.kind}`}>{item.kindLabel}</span>
                        {item.action === "delete" ? <span className="review-action-delete">删除</span> : null}
                      </span>
                    </button>
                  );
                })}
              </aside>
              <div className="review-preview-pane">
                {selectedChange ? (
                  <>
                    <div className="review-preview-head">
                      <div className="review-preview-title">
                        <strong>{selectedChange.title}</strong>
                        <span className={`review-kind-pill review-kind-${selectedChange.kind}`}>
                          {selectedChange.kindLabel}
                        </span>
                      </div>
                      {selectedChange.action === "update" ? (
                        <div className="wiki-reader-toolbar source-preview-mode-switch" role="group" aria-label="内容显示方式">
                          <button
                            aria-pressed={previewMode === "rich"}
                            onClick={() => setPreviewMode("rich")}
                            type="button"
                          >
                            阅读
                          </button>
                          <button
                            aria-pressed={previewMode === "raw"}
                            onClick={() => setPreviewMode("raw")}
                            type="button"
                          >
                            源码
                          </button>
                        </div>
                      ) : null}
                    </div>
                    <div className="review-preview-content">
                      {selectedChange.action === "delete" ? (
                        <div className="review-delete-notice">
                          <strong>此操作将删除该页面</strong>
                          <p>确认发布后，当前知识库中的「{selectedChange.title}」将被移除。</p>
                        </div>
                      ) : previewMode === "raw" ? (
                        <pre className="wiki-markdown-source"><code>{selectedChange.raw}</code></pre>
                      ) : (
                        <>
                          <div className="wiki-rendered">
                            <ReactMarkdown remarkPlugins={[remarkGfm]}>{selectedChange.body}</ReactMarkdown>
                          </div>
                          {selectedChange.related.length > 0 || selectedChange.citationLabels.length > 0 ? (
                            <div className="review-meta-footer">
                              {selectedChange.related.length > 0 ? (
                                <div className="review-meta-group">
                                  <span>关联知识</span>
                                  <div>
                                    {selectedChange.related.map((rel) => (
                                      <span className="review-meta-chip" key={rel}>
                                        {changeTitleByPath.get(rel) ?? rel.split("/").pop()?.replace(/\.md$/i, "") ?? rel}
                                      </span>
                                    ))}
                                  </div>
                                </div>
                              ) : null}
                              {selectedChange.citationLabels.length > 0 ? (
                                <div className="review-meta-group">
                                  <span>引用依据</span>
                                  <div>
                                    {selectedChange.citationLabels.map((label) => (
                                      <span className="review-meta-chip" key={label}>{label}</span>
                                    ))}
                                  </div>
                                </div>
                              ) : null}
                            </div>
                          ) : null}
                        </>
                      )}
                    </div>
                  </>
                ) : null}
              </div>
            </div>
            <form className="review-workbench-footer" onSubmit={(event) => void submitReview(event)}>
              {decision === "reject" ? (
                <div className="review-reject-panel">
                  <p className="form-error" role="alert">
                    {reviewingBatch
                      ? `拒绝后将删除整批草稿及本批次全部 ${reviewingSourceCount} 份原件，无法撤销（不影响已发布内容）。`
                      : "拒绝后将删除此次草稿及对应原件，无法撤销（不影响已发布内容）。"}
                  </p>
                  <textarea
                    aria-label="拒绝原因"
                    disabled={saving}
                    maxLength={2000}
                    minLength={3}
                    onChange={(event) => setExplanation(event.target.value)}
                    placeholder="填写拒绝发布的原因（至少 3 个字）…"
                    required
                    rows={2}
                    value={explanation}
                  />
                </div>
              ) : null}
              {reviewError ? <div className="form-error" role="alert">{reviewError}</div> : null}
              <div className="review-footer-actions">
                <button
                  className="button button-danger-outline"
                  disabled={saving}
                  onClick={() => {
                    setDecision(decision === "publish" ? "reject" : "publish");
                    setExplanation("");
                    setReviewError(null);
                  }}
                  type="button"
                >
                  {decision === "publish" ? "拒绝发布" : "返回发布"}
                </button>
                <div className="review-footer-right">
                  <button className="button button-secondary" disabled={saving}
                    onClick={() => setReviewing(null)} type="button">取消</button>
                  <button
                    className={decision === "publish" ? "button" : "button button-danger"}
                    disabled={saving || reviewExplanationError(decision, explanation) !== null}
                    type="submit"
                  >
                    {saving ? "正在处理…" : decision === "publish" ? "确认发布" : "确认拒绝并删除"}
                  </button>
                </div>
              </div>
            </form>
          </section>
        </div>
      ) : null}
    </>
  );
}
