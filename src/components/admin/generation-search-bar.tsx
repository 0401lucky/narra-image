"use client";

import {
  Calendar,
  ChevronDown,
  ChevronUp,
  Cpu,
  KeyRound,
  RotateCcw,
  Search,
  SlidersHorizontal,
  User as UserIcon,
  X,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useMemo, useState } from "react";

import { cn } from "@/lib/utils";
import {
  buildGenerationsFilterUrl,
  DEFAULT_GENERATION_PAGE_SIZE,
  GENERATION_MODE_LABELS,
  GENERATION_RANGE_LABELS,
  GENERATION_SORT_LABELS,
  GENERATION_SOURCE_LABELS,
  GENERATION_STATUS_LABELS,
  GENERATION_TYPE_LABELS,
  hasAnyGenerationsFilter,
  type GenerationChannelOption,
  type GenerationModeFilter,
  type GenerationPageSize,
  type GenerationSortFilter,
  type GenerationSourceFilter,
  type GenerationStatusFilter,
  type GenerationTimeRangeFilter,
  type GenerationTypeFilter,
  type GenerationsFilterState,
} from "./generations/filter-url";
import { AdminTabs, type AdminTabOption } from "./ui/admin-tabs";

export type {
  GenerationChannelOption,
  GenerationModeFilter,
  GenerationPageSize,
  GenerationSortFilter,
  GenerationSourceFilter,
  GenerationStatusFilter,
  GenerationTimeRangeFilter,
  GenerationTypeFilter,
  GenerationsFilterState,
};

type GenerationSearchBarProps = {
  channelId?: string;
  channels?: GenerationChannelOption[];
  coordinationCount?: number;
  from?: string;
  initialValue?: string;
  mode?: GenerationModeFilter;
  model?: string;
  modelSuggestions?: string[];
  pageSize?: GenerationPageSize;
  pendingCount?: number;
  range?: GenerationTimeRangeFilter;
  sort?: GenerationSortFilter;
  source?: GenerationSourceFilter;
  status?: GenerationStatusFilter;
  to?: string;
  token?: string;
  type?: GenerationTypeFilter;
  user?: string;
};

const QUICK_TIME_RANGES: Array<{
  label: string;
  value: GenerationTimeRangeFilter;
}> = [
  { label: "全部", value: "" },
  { label: "今天", value: "today" },
  { label: "24h", value: "24h" },
  { label: "7天", value: "7d" },
  { label: "30天", value: "30d" },
  { label: "自定义", value: "custom" },
];

export function GenerationSearchBar({
  channelId = "",
  channels = [],
  coordinationCount = 0,
  from = "",
  initialValue = "",
  mode = "",
  model = "",
  modelSuggestions = [],
  pageSize = DEFAULT_GENERATION_PAGE_SIZE,
  pendingCount = 0,
  range = "",
  sort = "newest",
  source = "",
  status = "",
  to = "",
  token = "",
  type = "",
  user = "",
}: GenerationSearchBarProps) {
  const router = useRouter();
  const modelListId = useId();

  const [qValue, setQValue] = useState(initialValue);
  const [userValue, setUserValue] = useState(user);
  const [modelValue, setModelValue] = useState(model);
  const [tokenValue, setTokenValue] = useState(token);
  const [fromValue, setFromValue] = useState(from);
  const [toValue, setToValue] = useState(to);

  // 当服务端 URL 参数变化（例如点击表内标签快筛、重置或浏览器前进后退）时同步输入框草稿
  const propSignature = `${initialValue}\0${user}\0${model}\0${token}\0${from}\0${to}`;
  const [syncedSignature, setSyncedSignature] = useState(propSignature);
  if (syncedSignature !== propSignature) {
    setSyncedSignature(propSignature);
    setQValue(initialValue);
    setUserValue(user);
    setModelValue(model);
    setTokenValue(token);
    setFromValue(from);
    setToValue(to);
  }

  const hasAdvancedActive = Boolean(
    channelId ||
      token ||
      type ||
      source ||
      mode ||
      range === "custom" ||
      from ||
      to ||
      sort !== "newest",
  );
  const [advancedOpen, setAdvancedOpen] = useState(hasAdvancedActive);
  const [prevHasAdvancedActive, setPrevHasAdvancedActive] =
    useState(hasAdvancedActive);
  if (prevHasAdvancedActive !== hasAdvancedActive) {
    setPrevHasAdvancedActive(hasAdvancedActive);
    if (hasAdvancedActive) {
      setAdvancedOpen(true);
    }
  }

  const currentFilters: GenerationsFilterState = useMemo(
    () => ({
      channelId,
      from: fromValue,
      mode,
      model: modelValue,
      page: 1,
      pageSize,
      q: qValue,
      range,
      sort,
      source,
      status,
      to: toValue,
      token: tokenValue,
      type,
      user: userValue,
    }),
    [
      channelId,
      fromValue,
      mode,
      modelValue,
      pageSize,
      qValue,
      range,
      sort,
      source,
      status,
      toValue,
      tokenValue,
      type,
      userValue,
    ],
  );

  const hasAnyFilter = hasAnyGenerationsFilter({
    channelId,
    from,
    mode,
    model,
    q: initialValue,
    range,
    sort,
    source,
    status,
    to,
    token,
    type,
    user,
  });

  const advancedActiveCount = [
    channelId,
    token,
    type,
    source,
    mode,
    range === "custom" || from || to ? "custom" : "",
    sort !== "newest" ? sort : "",
  ].filter(Boolean).length;

  function pushNext(overrides: Partial<GenerationsFilterState>) {
    const nextState: GenerationsFilterState = {
      ...currentFilters,
      ...overrides,
      page: 1,
    };
    if (overrides.range !== undefined && overrides.range !== "custom") {
      nextState.from = "";
      nextState.to = "";
    }
    router.push(buildGenerationsFilterUrl(nextState));
  }

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    const hasCustomDates = Boolean(fromValue.trim() || toValue.trim());
    pushNext({
      from: fromValue.trim(),
      model: modelValue.trim(),
      q: qValue.trim(),
      range: hasCustomDates ? "custom" : range,
      to: toValue.trim(),
      token: tokenValue.trim(),
      user: userValue.trim(),
    });
  }

  function handleResetAll() {
    setQValue("");
    setUserValue("");
    setModelValue("");
    setTokenValue("");
    setFromValue("");
    setToValue("");
    router.push(buildGenerationsFilterUrl({ pageSize }));
  }

  const statusTabs: AdminTabOption<GenerationStatusFilter>[] = [
    { label: "默认视图", value: "" },
    { label: "全部日志", value: "ALL" },
    { label: "已完成", value: "SUCCEEDED" },
    {
      badge: pendingCount > 0 ? pendingCount : undefined,
      label: "生成中",
      value: "ACTIVE",
    },
    { label: "已失败", value: "FAILED" },
    {
      badge: coordinationCount > 0 ? coordinationCount : undefined,
      label: "需协调",
      value: "COORDINATION",
    },
  ];

  const channelNameById = useMemo(
    () => new Map(channels.map((ch) => [ch.id, ch.name])),
    [channels],
  );

  const activeChips: Array<{
    key: string;
    label: string;
    onRemove: () => void;
  }> = [];

  if (initialValue) {
    activeChips.push({
      key: "q",
      label: `关键词: ${initialValue}`,
      onRemove: () => {
        setQValue("");
        pushNext({ q: "" });
      },
    });
  }
  if (user) {
    activeChips.push({
      key: "user",
      label: `用户: ${user}`,
      onRemove: () => {
        setUserValue("");
        pushNext({ user: "" });
      },
    });
  }
  if (model) {
    activeChips.push({
      key: "model",
      label: `模型: ${model}`,
      onRemove: () => {
        setModelValue("");
        pushNext({ model: "" });
      },
    });
  }
  if (channelId) {
    activeChips.push({
      key: "channelId",
      label: `渠道: ${channelNameById.get(channelId) ?? channelId}`,
      onRemove: () => pushNext({ channelId: "" }),
    });
  }
  if (token) {
    activeChips.push({
      key: "token",
      label: `令牌: ${token}`,
      onRemove: () => {
        setTokenValue("");
        pushNext({ token: "" });
      },
    });
  }
  if (status) {
    activeChips.push({
      key: "status",
      label: `状态: ${GENERATION_STATUS_LABELS[status]}`,
      onRemove: () => pushNext({ status: "" }),
    });
  }
  if (type) {
    activeChips.push({
      key: "type",
      label: `类型: ${GENERATION_TYPE_LABELS[type]}`,
      onRemove: () => pushNext({ type: "" }),
    });
  }
  if (source) {
    activeChips.push({
      key: "source",
      label: `入口: ${GENERATION_SOURCE_LABELS[source]}`,
      onRemove: () => pushNext({ source: "" }),
    });
  }
  if (mode) {
    activeChips.push({
      key: "mode",
      label: `模式: ${GENERATION_MODE_LABELS[mode]}`,
      onRemove: () => pushNext({ mode: "" }),
    });
  }
  if (range) {
    const timeDetail =
      range === "custom" && (from || to)
        ? `${from || "不限"} ~ ${to || "不限"}`
        : GENERATION_RANGE_LABELS[range];
    activeChips.push({
      key: "range",
      label: `时间: ${timeDetail}`,
      onRemove: () => {
        setFromValue("");
        setToValue("");
        pushNext({ from: "", range: "", to: "" });
      },
    });
  }
  if (sort !== "newest") {
    activeChips.push({
      key: "sort",
      label: `排序: ${GENERATION_SORT_LABELS[sort]}`,
      onRemove: () => pushNext({ sort: "newest" }),
    });
  }

  return (
    <form onSubmit={handleSubmit} className="studio-card grid gap-3.5 p-4">
      {/* Row 1: 状态快捷分段 + 快捷时间范围 */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <AdminTabs
          ariaLabel="按日志状态快速切换"
          layoutId="admin-generations-status-tabs"
          options={statusTabs}
          tone="accent"
          value={status}
          onChange={(nextStatus) => pushNext({ status: nextStatus })}
        />

        <div
          role="group"
          aria-label="快捷时间范围"
          className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-[#e5dec9] bg-[#efeae2]/70 p-1 text-xs"
        >
          <span className="inline-flex items-center gap-1 px-2 text-[11px] font-medium text-[#787068]">
            <Calendar className="size-3.5 text-[#8c827a]" aria-hidden />
            时段
          </span>
          {QUICK_TIME_RANGES.map((item) => {
            const active =
              item.value === "custom"
                ? range === "custom" || (advancedOpen && Boolean(fromValue || toValue))
                : range === item.value;
            return (
              <button
                key={item.value || "all"}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  if (item.value === "custom") {
                    setAdvancedOpen(true);
                  } else {
                    setFromValue("");
                    setToValue("");
                    pushNext({ from: "", range: item.value, to: "" });
                  }
                }}
                className={cn(
                  "rounded-lg px-2.5 py-1 text-xs font-medium transition",
                  active
                    ? "border border-[#e5dec9]/90 bg-white font-semibold text-[#c25934] shadow-2xs"
                    : "text-[#787068] hover:text-[#292524]",
                )}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Row 2: 核心日志检索栏（关键词 / 用户 / 模型 / 查询 + 展开高级） */}
      <div className="grid gap-2 md:grid-cols-12">
        <div className="relative md:col-span-4">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-[var(--ink-soft)]"
            aria-hidden
          />
          <input
            value={qValue}
            onChange={(event) => setQValue(event.target.value)}
            placeholder="搜索用户昵称、邮箱、任务 ID、提示词或模型…"
            aria-label="综合搜索关键词"
            className="w-full rounded-xl border border-[var(--admin-line)] bg-white py-2 pr-8 pl-9 text-xs outline-none sm:text-sm"
          />
          {qValue ? (
            <button
              type="button"
              onClick={() => {
                setQValue("");
                pushNext({ q: "" });
              }}
              className="absolute top-1/2 right-2.5 inline-flex size-5 -translate-y-1/2 items-center justify-center rounded-full text-[var(--ink-soft)] hover:bg-black/5 hover:text-[var(--ink)]"
              title="清空搜索"
              aria-label="清空搜索"
            >
              <X className="size-3.5" aria-hidden />
            </button>
          ) : null}
        </div>

        <div className="relative md:col-span-3">
          <UserIcon
            className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-[var(--ink-soft)]"
            aria-hidden
          />
          <input
            value={userValue}
            onChange={(event) => setUserValue(event.target.value)}
            placeholder="筛选用户（邮箱 / 昵称 / ID）"
            aria-label="按用户筛选"
            className="w-full rounded-xl border border-[var(--admin-line)] bg-white py-2 pr-3 pl-8 text-xs outline-none sm:text-sm"
          />
        </div>

        <div className="relative md:col-span-3">
          <Cpu
            className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-[var(--ink-soft)]"
            aria-hidden
          />
          <input
            value={modelValue}
            onChange={(event) => setModelValue(event.target.value)}
            list={modelSuggestions.length > 0 ? modelListId : undefined}
            placeholder="筛选模型名称（如 gpt-image）"
            aria-label="按模型名称筛选"
            className="w-full rounded-xl border border-[var(--admin-line)] bg-white py-2 pr-3 pl-8 font-mono text-xs outline-none sm:text-sm"
          />
          {modelSuggestions.length > 0 ? (
            <datalist id={modelListId}>
              {modelSuggestions.map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
          ) : null}
        </div>

        <div className="flex items-center gap-2 md:col-span-2">
          <button
            type="submit"
            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#c25934] px-3.5 py-2 text-xs font-semibold text-white shadow-2xs transition hover:bg-[#ad4c2a] sm:text-sm"
          >
            <Search className="size-3.5" aria-hidden />
            搜索
          </button>
          <button
            type="button"
            onClick={() => setAdvancedOpen((prev) => !prev)}
            aria-expanded={advancedOpen}
            className={cn(
              "inline-flex shrink-0 items-center gap-1 rounded-xl border px-2.5 py-2 text-xs font-medium transition",
              advancedOpen || advancedActiveCount > 0
                ? "border-[#c25934]/35 bg-[#f9e6df]/75 text-[#c25934]"
                : "border-[var(--admin-line)] bg-white text-[var(--ink-soft)] hover:text-[var(--ink)]",
            )}
            title="展开或收起更多筛选条件"
          >
            <SlidersHorizontal className="size-3.5" aria-hidden />
            <span className="hidden xl:inline">筛选</span>
            {advancedActiveCount > 0 ? (
              <span className="rounded-full bg-[#c25934] px-1.5 py-0.2 font-mono text-[10px] font-semibold text-white">
                {advancedActiveCount}
              </span>
            ) : null}
            {advancedOpen ? (
              <ChevronUp className="size-3.5" aria-hidden />
            ) : (
              <ChevronDown className="size-3.5" aria-hidden />
            )}
          </button>
        </div>
      </div>

      {/* Row 3: 高级多维筛选面板（渠道 / 令牌 / 类型 / 入口 / 模式 / 排序 / 自定义时段） */}
      {advancedOpen ? (
        <div className="grid gap-2.5 rounded-xl border border-[var(--line)]/80 bg-[#faf7f1]/80 p-3 text-xs sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6">
          <label className="grid gap-1">
            <span className="text-[11px] font-medium text-[var(--ink-soft)]">
              生图渠道
            </span>
            <select
              value={channelId}
              aria-label="按具体渠道筛选"
              onChange={(e) => pushNext({ channelId: e.target.value })}
              className="rounded-lg border border-[var(--admin-line)] bg-white px-2.5 py-1.5 text-xs font-medium text-[var(--ink)] outline-none"
            >
              <option value="">全部内置渠道</option>
              {channels.map((ch) => (
                <option key={ch.id} value={ch.id}>
                  {ch.name}
                  {ch.isActive === false ? "（已停用）" : ""}
                </option>
              ))}
            </select>
          </label>

          <label className="grid gap-1">
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--ink-soft)]">
              <KeyRound className="size-3" aria-hidden />
              API 令牌
            </span>
            <input
              value={tokenValue}
              onChange={(e) => setTokenValue(e.target.value)}
              placeholder="令牌名称或前缀…"
              aria-label="按 API 令牌筛选"
              className="rounded-lg border border-[var(--admin-line)] bg-white px-2.5 py-1.5 font-mono text-xs text-[var(--ink)] outline-none"
            />
          </label>

          <label className="grid gap-1">
            <span className="text-[11px] font-medium text-[var(--ink-soft)]">
              任务类型
            </span>
            <select
              value={type}
              aria-label="按生成类型筛选"
              onChange={(e) =>
                pushNext({ type: e.target.value as GenerationTypeFilter })
              }
              className="rounded-lg border border-[var(--admin-line)] bg-white px-2.5 py-1.5 text-xs font-medium text-[var(--ink)] outline-none"
            >
              <option value="">全部类型</option>
              <option value="TEXT_TO_IMAGE">文生图</option>
              <option value="IMAGE_TO_IMAGE">图生图</option>
              <option value="TEXT_TO_VIDEO">文生视频</option>
              <option value="IMAGE_TO_VIDEO">图生视频</option>
            </select>
          </label>

          <label className="grid gap-1">
            <span className="text-[11px] font-medium text-[var(--ink-soft)]">
              调用入口
            </span>
            <select
              value={source}
              aria-label="按调用来源筛选"
              onChange={(e) =>
                pushNext({ source: e.target.value as GenerationSourceFilter })
              }
              className="rounded-lg border border-[var(--admin-line)] bg-white px-2.5 py-1.5 text-xs font-medium text-[var(--ink)] outline-none"
            >
              <option value="">全部入口</option>
              <option value="WEB">网页端</option>
              <option value="API">API 密钥调用</option>
            </select>
          </label>

          <label className="grid gap-1">
            <span className="text-[11px] font-medium text-[var(--ink-soft)]">
              渠道模式
            </span>
            <select
              value={mode}
              aria-label="按渠道模式筛选"
              onChange={(e) =>
                pushNext({ mode: e.target.value as GenerationModeFilter })
              }
              className="rounded-lg border border-[var(--admin-line)] bg-white px-2.5 py-1.5 text-xs font-medium text-[var(--ink)] outline-none"
            >
              <option value="">全部模式</option>
              <option value="BUILT_IN">系统内置渠道</option>
              <option value="CUSTOM">用户自填渠道</option>
            </select>
          </label>

          <label className="grid gap-1">
            <span className="text-[11px] font-medium text-[var(--ink-soft)]">
              排序规则
            </span>
            <select
              value={sort}
              aria-label="按排序规则筛选"
              onChange={(e) =>
                pushNext({ sort: e.target.value as GenerationSortFilter })
              }
              className="rounded-lg border border-[var(--admin-line)] bg-white px-2.5 py-1.5 text-xs font-medium text-[var(--ink)] outline-none"
            >
              <option value="newest">时间倒序（最新）</option>
              <option value="oldest">时间正序（最早）</option>
              <option value="credits_desc">积分消耗最高</option>
              <option value="retries_desc">重试次数最多</option>
            </select>
          </label>

          {/* 自定义时间范围输入 */}
          <div className="grid gap-2 sm:col-span-2 lg:col-span-4 xl:col-span-6 xl:grid-cols-[1fr_1fr_auto] xl:items-end">
            <label className="grid gap-1">
              <span className="text-[11px] font-medium text-[var(--ink-soft)]">
                开始日期（含当天 00:00）
              </span>
              <input
                type="date"
                value={fromValue}
                aria-label="开始日期"
                onChange={(e) => setFromValue(e.target.value)}
                className="rounded-lg border border-[var(--admin-line)] bg-white px-2.5 py-1.5 font-mono text-xs text-[var(--ink)] outline-none"
              />
            </label>
            <label className="grid gap-1">
              <span className="text-[11px] font-medium text-[var(--ink-soft)]">
                结束日期（含当天 23:59）
              </span>
              <input
                type="date"
                value={toValue}
                aria-label="结束日期"
                onChange={(e) => setToValue(e.target.value)}
                className="rounded-lg border border-[var(--admin-line)] bg-white px-2.5 py-1.5 font-mono text-xs text-[var(--ink)] outline-none"
              />
            </label>
            <button
              type="button"
              onClick={() =>
                pushNext({
                  from: fromValue.trim(),
                  range: fromValue.trim() || toValue.trim() ? "custom" : "",
                  to: toValue.trim(),
                  token: tokenValue.trim(),
                })
              }
              className="rounded-lg border border-[#c25934]/35 bg-white px-3.5 py-1.5 text-xs font-semibold text-[#c25934] transition hover:bg-[#f9e6df]/60"
            >
              应用高级筛选
            </button>
          </div>
        </div>
      ) : null}

      {/* Row 4: 已激活筛选 Chips 条 */}
      {hasAnyFilter && activeChips.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--line)]/60 pt-2.5 text-xs">
          <span className="text-[11px] font-medium text-[var(--ink-soft)]">
            已生效筛选：
          </span>
          {activeChips.map((chip) => (
            <span
              key={chip.key}
              className="inline-flex items-center gap-1 rounded-full border border-[#c25934]/25 bg-[#f9e6df]/75 px-2.5 py-0.5 text-[11px] font-medium text-[#8a3c20]"
            >
              <span className="max-w-[200px] truncate">{chip.label}</span>
              <button
                type="button"
                onClick={chip.onRemove}
                aria-label={`移除筛选 ${chip.label}`}
                className="inline-flex size-3.5 items-center justify-center rounded-full hover:bg-[#c25934]/15"
              >
                <X className="size-3" aria-hidden />
              </button>
            </span>
          ))}
          <button
            type="button"
            onClick={handleResetAll}
            className="ml-auto inline-flex items-center gap-1 rounded-lg border border-[var(--line)] bg-[#faf7f1] px-2.5 py-1 text-[11px] font-medium text-[var(--ink-soft)] transition hover:border-[#c25934]/40 hover:text-[#c25934]"
          >
            <RotateCcw className="size-3" aria-hidden />
            重置筛选
          </button>
        </div>
      ) : null}
    </form>
  );
}
