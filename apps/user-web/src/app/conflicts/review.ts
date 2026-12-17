import type { AgentRun, Conflict, Draft } from "@wiki-agent/web-ui";

const RISK_LABELS: Record<string, string> = {
  unresolved_conflicts: "存在待处理冲突",
  too_many_changed_pages: "改动页面过多",
  change_ratio_too_large: "现有内容改写较多",
  too_many_new_claims: "新增结论过多",
  source_trust_too_low: "来源可信度不足",
  citations_incomplete: "来源引用不完整",
  contains_deletions: "包含页面删除",
  contains_renames: "包含页面重命名",
  contains_entity_merges: "包含实体合并",
  schema_invalid: "页面格式校验未通过",
  links_invalid: "页面链接校验未通过",
  verifier_failed: "独立校验未通过",
  workflow_degraded: "编译流程降级",
  stale_base_commit: "Wiki 版本已变化"
};

export function draftCompilationRun(draft: Draft, runs: AgentRun[]): AgentRun | undefined {
  return runs.find((item) =>
    item.kind === "compile_source" && item.result_json?.draft_id === draft.id
  );
}

export function reviewReasons(draft: Draft, runs: AgentRun[]): string[] {
  const run = draftCompilationRun(draft, runs);
  const violations = run?.result_json?.risk_violations;
  const reasons = Array.isArray(violations)
    ? violations.filter((value): value is string => typeof value === "string")
      .map((value) => RISK_LABELS[value] ?? value)
    : [];
  if (Object.keys(draft.files).some((path) => path.startsWith("pending/")) &&
      !reasons.includes(RISK_LABELS.unresolved_conflicts)) {
    reasons.push(RISK_LABELS.unresolved_conflicts);
  }
  return reasons;
}

export type ConflictGroup = {
  id: string;
  title: string;
  conflicts: Conflict[];
  sources: string[];
  updated: string;
};

function compareUpdated(a: string, b: string): number {
  const difference = Date.parse(a) - Date.parse(b);
  return Number.isNaN(difference) ? a.localeCompare(b) : difference;
}

export function groupConflicts(conflicts: Conflict[]): ConflictGroup[] {
  const groups = new Map<string, ConflictGroup>();
  for (const conflict of conflicts) {
    const id = conflict.batch_id ? `batch:${conflict.batch_id}` : `page:${conflict.path}`;
    const group = groups.get(id);
    if (!group) {
      groups.set(id, {
        id,
        title: conflict.batch_id ? conflict.batch_title || "批量导入的待处理冲突" : conflict.title,
        conflicts: [conflict],
        sources: [...new Set(conflict.sources)],
        updated: conflict.updated
      });
    } else {
      group.conflicts.push(conflict);
      group.sources = [...new Set([...group.sources, ...conflict.sources])];
      if (conflict.batch_title) group.title = conflict.batch_title;
      if (compareUpdated(conflict.updated, group.updated) > 0) group.updated = conflict.updated;
    }
  }
  return [...groups.values()].sort((a, b) => compareUpdated(b.updated, a.updated));
}

export function openDrafts(drafts: Draft[]): Draft[] {
  return drafts.filter((draft) => draft.status === "open");
}

export function reviewExplanationError(decision: "publish" | "reject", explanation: string): string | null {
  if (decision === "reject" && explanation.trim().length < 3) {
    return "请填写至少 3 个字符的拒绝原因。";
  }
  return null;
}

export function reviewFailureMessage(message: string): string {
  const messages: Record<string, string> = {
    "Source is still being processed": "原件仍在处理中，暂时不能删除。请等待处理结束后再拒绝发布。",
    "Source is referenced by Wiki pages; remove the references first":
      "该原件已被发布的 Wiki 页面引用，不能删除。此次拒绝未执行，草稿和原件均保留。",
    "Source is referenced by a draft; remove the draft first":
      "其他草稿也在使用该原件，不能删除。此次拒绝未执行，草稿和原件均保留。",
    "Source deleted, but object cleanup failed":
      "草稿、原件记录及处理记录已删除，但原件文件清理失败。请查看运行日志。",
    "Invalid source object path": "原件存储路径异常，已停止删除。草稿和原件均保留。"
  };
  return messages[message] ?? message;
}

export type DraftPageKind = "source" | "entity" | "concept" | "pending";

export type ParsedDraftChange = {
  path: string;
  action: "update" | "delete";
  kind: DraftPageKind;
  kindLabel: string;
  title: string;
  body: string;
  raw: string | null;
  related: string[];
  citationLabels: string[];
};

const KIND_LABELS: Record<DraftPageKind, string> = {
  source: "来源摘要",
  entity: "实体",
  concept: "概念",
  pending: "冲突"
};

function inferKind(path: string, frontmatterType?: string): DraftPageKind {
  if (frontmatterType === "source" || frontmatterType === "entity" ||
      frontmatterType === "concept" || frontmatterType === "pending") {
    return frontmatterType;
  }
  if (path.startsWith("sources/")) return "source";
  if (path.startsWith("entities/")) return "entity";
  if (path.startsWith("concepts/")) return "concept";
  if (path.startsWith("pending/")) return "pending";
  return "entity";
}

function unquoteYaml(value: string): string {
  const trimmed = value.trim();
  if ((trimmed.startsWith("'") && trimmed.endsWith("'")) ||
      (trimmed.startsWith('"') && trimmed.endsWith('"'))) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

export function cleanDraftTitle(title: string): string {
  return title.replace(/^Compile\s+/i, "").trim() || title;
}

export function parseDraftChange(path: string, content: string | null): ParsedDraftChange {
  const fallbackName = path.split("/").pop()?.replace(/\.md$/i, "") || path;
  if (content === null) {
    const kind = inferKind(path);
    return {
      path,
      action: "delete",
      kind,
      kindLabel: KIND_LABELS[kind],
      title: fallbackName,
      body: "",
      raw: null,
      related: [],
      citationLabels: []
    };
  }

  let title = fallbackName;
  let frontmatterType: string | undefined;
  let body = content;
  const related: string[] = [];
  const citationLabels: string[] = [];

  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(content);
  if (match) {
    const yaml = match[1];
    body = match[2].trim();
    const lines = yaml.split(/\r?\n/);
    let section: "root" | "related" | "citations" = "root";
    for (const line of lines) {
      if (!line.trim()) continue;
      if (!line.startsWith(" ") && !line.startsWith("\t")) {
        section = "root";
        const colon = line.indexOf(":");
        if (colon > 0) {
          const key = line.slice(0, colon).trim();
          const value = line.slice(colon + 1).trim();
          if (key === "title" && value) title = unquoteYaml(value);
          else if (key === "type" && value) frontmatterType = unquoteYaml(value);
          else if (key === "related") section = "related";
          else if (key === "citations") section = "citations";
        }
        continue;
      }
      if (section === "related") {
        const item = /^\s*-\s*(.+)$/.exec(line);
        if (item) related.push(unquoteYaml(item[1]));
      } else if (section === "citations") {
        const label = /^\s*label:\s*(.+)$/.exec(line);
        if (label) citationLabels.push(unquoteYaml(label[1]));
      }
    }
  }

  const kind = inferKind(path, frontmatterType);
  return {
    path,
    action: "update",
    kind,
    kindLabel: KIND_LABELS[kind],
    title,
    body,
    raw: content,
    related: [...new Set(related)],
    citationLabels: [...new Set(citationLabels)]
  };
}

export function summarizeDraftChanges(changes: ParsedDraftChange[]): string {
  const counts: Record<DraftPageKind, number> = { source: 0, entity: 0, concept: 0, pending: 0 };
  let deletes = 0;
  for (const item of changes) {
    if (item.action === "delete") deletes += 1;
    else counts[item.kind] += 1;
  }
  const parts: string[] = [];
  if (counts.source) parts.push(`${counts.source} 篇来源摘要`);
  if (counts.entity) parts.push(`${counts.entity} 篇实体`);
  if (counts.concept) parts.push(`${counts.concept} 篇概念`);
  if (counts.pending) parts.push(`${counts.pending} 篇冲突`);
  if (deletes) parts.push(`${deletes} 篇删除`);
  return `共 ${changes.length} 项变更${parts.length ? ` · ${parts.join(" · ")}` : ""}`;
}
