import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";

const mocks = vi.hoisted(() => ({ download: vi.fn(), refresh: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock("@/components/works/download-image", () => ({ downloadImage: mocks.download }));

import { WorkDetailPanel } from "@/components/works/work-detail-panel";
import inspectorStyles from "@/components/ui/image-inspector.module.css";
import { serializePublicWorkDetail, serializeWork } from "@/lib/prisma-mappers";

import { createPrivacyWork, workPrivacySentinels } from "./helpers/work-privacy-fixtures";

const detailUrl = "https://homepage.unit.invalid/works/work_privacy_fixture";

beforeEach(() => {
  vi.resetAllMocks();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("public image detail consumer", () => {
  it("renders redacted null prompts without exposing owner controls and retains full-image actions", async () => {
    const user = userEvent.setup();
    const work = serializePublicWorkDetail(serializeWork(createPrivacyWork()));

    render(<WorkDetailPanel detailUrl={detailUrl} isOwner={false} work={work} />);

    expect(screen.getByText("作者未公开提示词。")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "查看完整提示词" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "申请下架" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "返回作品页" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "下载图片" }));
    expect(mocks.download).toHaveBeenCalledWith(work.url);
    await user.click(screen.getByRole("button", { name: "作品图片" }));
    const enlarged = await screen.findByRole("img", { name: "作品大图" });
    const imageSource = new URL(enlarged.getAttribute("src")!, detailUrl);
    expect(imageSource.searchParams.get("url")).toBe(work.url);
    expect(enlarged).toHaveClass(inspectorStyles.image);
    expect(screen.getByRole("dialog")).toContainElement(enlarged);
  });

  it("keeps keyboard navigation and scrolling inside the zoom view until Escape", async () => {
    const user = userEvent.setup();
    const work = serializePublicWorkDetail(serializeWork(createPrivacyWork()));
    const { container } = render(<WorkDetailPanel detailUrl={detailUrl} isOwner={false} work={work} />);
    const zoom = screen.getByRole("button", { name: "作品图片" });
    expect(zoom).toHaveAttribute("aria-haspopup", "dialog");
    zoom.focus();
    await user.keyboard("{Enter}");
    const close = await screen.findByRole("button", { name: "关闭大图" });
    expect(close).toHaveFocus();
    expect(container).toHaveAttribute("inert");
    expect(document.body.style.overflow).toBe("hidden");
    await user.tab({ shift: true });
    expect(screen.getByRole("button", { name: "下载这张图" })).toHaveFocus();
    await user.tab();
    expect(close).toHaveFocus();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(zoom).toHaveFocus());
    expect(container).not.toHaveAttribute("inert");
    expect(document.body.style.overflow).not.toBe("hidden");
  });

  it("allows full published positive and negative prompts without management data", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    const work = serializePublicWorkDetail(serializeWork(createPrivacyWork({ showPromptPublic: true })));

    render(<WorkDetailPanel detailUrl={detailUrl} isOwner={false} work={work} />);
    await user.click(screen.getByRole("button", { name: "查看完整提示词" }));
    await user.click(screen.getByRole("button", { name: "复制提示词" }));

    expect(writeText).toHaveBeenCalledWith(
      `主提示词:\n${workPrivacySentinels.prompt}\n\n负向提示词:\n${workPrivacySentinels.negativePrompt}`,
    );
    expect(screen.queryByText(workPrivacySentinels.reviewNote)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "申请下架" })).not.toBeInTheDocument();
  });
});

describe("owner detail management compatibility", () => {
  it.each([
    { showcaseStatus: "PENDING", label: "提交时间", timeField: "submittedAt" },
    { showcaseStatus: "FEATURED", label: "公开时间", timeField: "featuredAt" },
  ] as const)("hydrates the owner’s $label across time zones before switching to local time",
    async ({ showcaseStatus, label, timeField }) => {
      const NativeDateTimeFormat = Intl.DateTimeFormat;
      const timestamp = new Date("2026-12-17T23:15:00Z");
      let defaultTimeZone = "America/Los_Angeles";
      const dateTimeFormat = vi.spyOn(Intl, "DateTimeFormat").mockImplementation(function (locales, options) {
        return new NativeDateTimeFormat(locales, { ...options, timeZone: options?.timeZone ?? defaultTimeZone });
      });
      const work = serializeWork(createPrivacyWork({ showcaseStatus, [timeField]: timestamp }));
      const panel = <WorkDetailPanel detailUrl={detailUrl} isOwner work={work} />;
      const container = document.createElement("div");
      document.body.append(container);
      let hydrated: ReturnType<typeof hydrateRoot> | undefined;
      try {
        container.innerHTML = renderToString(panel);
        expect(container.textContent).toContain(`${label} 12/17 23:15`);
        defaultTimeZone = "Asia/Shanghai";
        const recover = vi.fn();
        await act(async () => { hydrated = hydrateRoot(container, panel, { onRecoverableError: recover }); });
        expect(recover).not.toHaveBeenCalled();
        expect(container.textContent).toContain(`${label} 12/18 07:15`);
      } finally {
        await act(async () => { hydrated?.unmount(); });
        container.remove();
        dateTimeFormat.mockRestore();
      }
    });
  it("retains cleaned image history and private prompts without requesting or reusing its file", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const work = serializeWork(createPrivacyWork({
      showcaseStatus: "PRIVATE", mediaAssetId: "cleaned_asset", mediaAsset: { state: "DELETED", activeObjectId: null },
    }));
    render(<WorkDetailPanel detailUrl={detailUrl} isOwner work={work} />);

    expect(screen.getByTestId("work-image")).toHaveAttribute("data-availability", "cleaned");
    expect(screen.getByText("图片已清理")).toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "作品图片" })).not.toBeInTheDocument();
    for (const name of ["下载图片", "投稿首页"]) {
      const button = screen.getByRole("button", { name });
      expect(button).toBeDisabled();
      await user.click(button);
    }
    await user.click(screen.getByRole("button", { name: "查看完整提示词" }));
    const fullPrompts = screen.getAllByText(workPrivacySentinels.prompt, { normalizer: (text) => text });
    for (const fullPrompt of fullPrompts) expect(fullPrompt.textContent).toBe(workPrivacySentinels.prompt);
    expect(work).toMatchObject({ generationStatus: "succeeded", jobId: workPrivacySentinels.jobId });
    expect(mocks.download).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("retains private prompts, rejection notes and opt-in submission", async () => {
    const user = userEvent.setup();
    const work = serializeWork(createPrivacyWork({ showcaseStatus: "PRIVATE" }));
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === `/api/me/works/${work.id}/incentives`) {
        return Response.json({ data: { notice: null } });
      }
      return Response.json({ data: { mediaType: "image", work: { ...work, showcaseStatus: "PENDING" } } });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<WorkDetailPanel detailUrl={detailUrl} isOwner work={work} />);

    expect(screen.getByText(workPrivacySentinels.reviewNote)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "查看完整提示词" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "返回作品页" })).toHaveAttribute("href", "/works");
    await user.click(screen.getByRole("button", { name: "投稿首页" }));
    expect(screen.queryByLabelText("投稿激励说明")).not.toBeInTheDocument();
    const publishPrompt = screen.getByRole("checkbox", { name: "允许公开页面显示完整提示词" });
    expect(publishPrompt).not.toBeChecked();
    await user.click(publishPrompt);
    await user.click(screen.getByRole("button", { name: "确认投稿" }));

    expect(fetchMock).toHaveBeenCalledWith(`/api/me/works/${work.id}/showcase`, expect.objectContaining({
      method: "PATCH",
      body: JSON.stringify({ action: "submit", showPromptPublic: true }),
    }));
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalled());
  });


  it("refreshes applicable rewards each time and never carries consent across submissions", async () => {
    const user = userEvent.setup();
    const work = serializeWork(createPrivacyWork({ showcaseStatus: "PRIVATE", showPromptPublic: true }));
    let price = 7;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === `/api/me/works/${work.id}/incentives`) {
        return Response.json({ data: { notice: {
          hidden: [],
          shared: [{ label: "完整提示词共享", credits: price, requiresPrompt: true, dailyLimit: 2 }],
          remaining: 21,
        } } });
      }
      return Response.json({ data: { mediaType: "image", work: { ...work, showcaseStatus: "PENDING" } } });
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<WorkDetailPanel detailUrl={detailUrl} isOwner work={work} />);
    expect(fetchMock).not.toHaveBeenCalled();
    const open = screen.getByRole("button", { name: "投稿首页" });
    await user.click(open);
    const hint = await screen.findByLabelText("投稿激励说明");
    expect(hint).toHaveTextContent("自愿共享完整提示词，可能获得 7 分");
    expect(hint).toHaveTextContent("每日最多 2 次");
    expect(hint).toHaveTextContent("首次隐藏提示词，之后再公开也不能补领");
    const checkbox = screen.getByRole("checkbox", { name: "允许公开页面显示完整提示词" });
    expect(checkbox).not.toBeChecked();
    await user.click(checkbox);
    expect(hint).toHaveTextContent("完整提示词共享 · 每日最多 2 次");
    await user.click(screen.getByRole("button", { name: "取消" }));
    price = 13;
    await user.click(open);
    expect(await screen.findByLabelText("投稿激励说明")).toHaveTextContent("可能获得 13 分");
    expect(screen.getByRole("checkbox", { name: "允许公开页面显示完整提示词" })).not.toBeChecked();
    await user.click(screen.getByRole("button", { name: "确认投稿" }));
    expect(fetchMock).toHaveBeenCalledWith(`/api/me/works/${work.id}/showcase`, expect.objectContaining({
      method: "PATCH", body: JSON.stringify({ action: "submit", showPromptPublic: false }),
    }));
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalled());
  });

  it("does not block ordinary submissions on a failed hint read", async () => {
    const user = userEvent.setup();
    const work = serializeWork(createPrivacyWork({ showcaseStatus: "PRIVATE" }));
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(Response.json({ data: { mediaType: "image", work } }));
    vi.stubGlobal("fetch", fetchMock);
    render(<WorkDetailPanel detailUrl={detailUrl} isOwner work={work} />);
    await user.click(screen.getByRole("button", { name: "投稿首页" }));
    expect(screen.queryByLabelText("投稿激励说明")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "确认投稿" }));
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalled());
  });

  it.each([
    { showcaseStatus: "PENDING", label: "撤回投稿", action: "withdraw" },
    { showcaseStatus: "FEATURED", label: "申请下架", action: "request_unfeature" },
  ] as const)("retains $label for the owner", async ({ showcaseStatus, label, action }) => {
    const user = userEvent.setup();
    const work = serializeWork(createPrivacyWork({ showcaseStatus }));
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);

    render(<WorkDetailPanel detailUrl={detailUrl} isOwner work={work} />);
    await user.click(screen.getByRole("button", { name: label }));

    expect(fetchMock).toHaveBeenCalledWith(`/api/me/works/${work.id}/showcase`, expect.objectContaining({
      method: "PATCH",
      body: JSON.stringify({ action }),
    }));
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalled());
  });
});

it("retains the exact legacy original URL for detail, enlargement and download", async () => {
  const user = userEvent.setup();
  const url = `/api/works/work_1/image?v=${"a".repeat(64)}`;
  const work = serializePublicWorkDetail(serializeWork(createPrivacyWork({ url })));
  render(<WorkDetailPanel detailUrl={detailUrl} isOwner={false} work={work} />);
  expect(screen.getByAltText("作品图片")).toHaveAttribute("src", url);
  await user.click(screen.getByRole("button", { name: "下载图片" }));
  expect(mocks.download).toHaveBeenCalledWith(url);
  await user.click(screen.getByRole("button", { name: "作品图片" }));
  expect(await screen.findByAltText("作品大图")).toHaveAttribute("src", url);
});
