import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CreatorRuleEditor } from "@/components/admin/benefits/creator-rule-editor";
import { ADMIN_COMMAND_ITEMS, resolveAdminBreadcrumb } from "@/components/admin/constants";
import { DEFAULT_CREATOR_CONFIG } from "@/lib/benefits/creator-rules";

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

const send = vi.fn();
const now = Date.parse("2026-12-14T16:00:00Z");
const saveButton = () => screen.getByRole("button", { name: "保存激励规则" });

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", send);
});
afterEach(() => vi.unstubAllGlobals());

describe("积分与激励编辑器", () => {
  it("命令面板和面包屑沿用福利权限入口", () => {
    expect(ADMIN_COMMAND_ITEMS.find((item) => item.href === "/admin/benefits")?.label).toBe("积分与激励");
    expect(resolveAdminBreadcrumb("/admin/benefits").title).toBe("积分与激励");
  });

  it("七个开关独立，修改积分不会开启；确认提示词奖励后只提交该项启用并刷新版本", async () => {
    const user = userEvent.setup();
    const initial = structuredClone(DEFAULT_CREATOR_CONFIG);
    render(<CreatorRuleEditor initial={initial} asOf={now} />);
    expect(screen.getAllByRole("switch", { checked: false })).toHaveLength(7);
    await user.click(screen.getByText("完整提示词共享"));
    const credits = screen.getByLabelText("完整提示词共享 · 奖励积分");
    await user.clear(credits);
    await user.type(credits, "8");
    expect(screen.getAllByRole("switch", { checked: false })).toHaveLength(7);
    await user.click(saveButton());
    const dialog = screen.getByRole("dialog", { name: "确认修改激励规则" });
    await waitFor(() => expect(within(dialog).getByText(/奖励积分：2 → 8/)).toBeVisible());
    expect(within(dialog).queryByText(/开关/)).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "取消" }));
    expect(send).not.toHaveBeenCalled();
    await user.click(screen.getByRole("switch", { name: "开启完整提示词共享" }));
    await user.click(saveButton());
    await waitFor(() => expect(screen.getByText(/开关：关闭 → 开启/)).toBeVisible());
    const expected = structuredClone(initial);
    Object.assign(expected.rules.PROMPT_SHARED, { enabled: true, credits: 8 });
    send.mockResolvedValueOnce(Response.json({ data: { config: { ...expected, version: 1 } } }));
    await user.click(screen.getByRole("button", { name: "确认保存" }));
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
    expect(send).toHaveBeenCalledWith("/api/admin/benefits/creator", expect.objectContaining({ method: "PATCH" }));
    expect(JSON.parse(send.mock.calls[0][1].body)).toEqual(expected);
    expect(screen.getByText(/v1 · 已保存 1 项开启/)).toBeVisible();
    expect(initial).toEqual(DEFAULT_CREATOR_CONFIG);
  });

  it("北京时区起点含终点不含；里程碑逆序直接报错不提交", async () => {
    const user = userEvent.setup();
    const config = structuredClone(DEFAULT_CREATOR_CONFIG);
    Object.assign(config.rules.IMAGE_LIKED, { enabled: true, startsAt: "2026-12-15T00:00:00+08:00" });
    Object.assign(config.rules.IMAGE_PUBLIC, { enabled: true, endsAt: "2026-12-15T00:00:00+08:00" });
    render(<CreatorRuleEditor initial={config} asOf={now} />);
    expect(screen.getByText("生效中")).toBeVisible();
    expect(screen.getByText("已到期")).toBeVisible();
    await user.click(screen.getByText("获赞里程碑 · 第二档"));
    fireEvent.change(screen.getByLabelText("获赞里程碑 · 第二档 · 有效赞门槛"), { target: { value: 10 } });
    await user.click(saveButton());
    expect(screen.getByRole("alert")).toHaveTextContent("里程碑门槛必须为严格递增的正整数");
    expect(send).not.toHaveBeenCalled();
  });

  it("保存冲突保留本地编辑，不允许重试覆盖，显式刷新获取新版本", async () => {
    const user = userEvent.setup();
    render(<CreatorRuleEditor initial={DEFAULT_CREATOR_CONFIG} asOf={now} />);
    await user.click(screen.getByRole("switch", { name: "开启图片首次公开" }));
    await user.click(saveButton());
    send.mockResolvedValueOnce(Response.json({ error: "配置版本已变化" }, { status: 409 }));
    await user.click(screen.getByRole("button", { name: "确认保存" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("配置版本已变化");
    expect(screen.getByRole("switch", { name: "开启图片首次公开" })).toBeChecked();
    expect(saveButton()).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "放弃草稿并刷新" }));
    expect(refresh).toHaveBeenCalledOnce();
  });
});
