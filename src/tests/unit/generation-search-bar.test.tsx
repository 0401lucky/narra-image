import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { GenerationSearchBar } from "@/components/admin/generation-search-bar";

const { mockPush } = vi.hoisted(() => ({
  mockPush: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: mockPush,
  }),
}));

describe("后台使用日志筛选控制台", () => {
  beforeEach(() => {
    mockPush.mockReset();
  });

  it("提交关键词、用户和模型筛选并重置到第一页", async () => {
    const user = userEvent.setup();
    render(<GenerationSearchBar initialValue="" />);

    await user.type(
      screen.getByPlaceholderText("搜索用户昵称、邮箱、任务 ID、提示词或模型…"),
      "cyberpunk",
    );
    await user.type(
      screen.getByLabelText("按用户筛选"),
      "alice@example.com",
    );
    await user.type(
      screen.getByLabelText("按模型名称筛选"),
      "gpt-image-2",
    );
    await user.click(screen.getByRole("button", { name: "搜索" }));

    expect(mockPush).toHaveBeenCalledWith(
      "/admin/generations?q=cyberpunk&model=gpt-image-2&user=alice%40example.com",
    );
  });

  it("清空搜索时回到干净的基础日志路径", async () => {
    const user = userEvent.setup();
    render(<GenerationSearchBar initialValue="alice" />);

    await user.click(screen.getByRole("button", { name: "清空搜索" }));

    expect(mockPush).toHaveBeenCalledWith("/admin/generations");
  });

  it("支持状态分段标签与快捷时间范围切换", async () => {
    const user = userEvent.setup();
    render(
      <GenerationSearchBar
        coordinationCount={3}
        initialValue=""
        pendingCount={2}
      />,
    );

    await user.click(screen.getByRole("tab", { name: /需协调/ }));
    expect(mockPush).toHaveBeenLastCalledWith(
      "/admin/generations?status=COORDINATION",
    );

    await user.click(screen.getByRole("button", { name: "7天" }));
    expect(mockPush).toHaveBeenLastCalledWith("/admin/generations?range=7d");
  });

  it("展开高级筛选并支持渠道、令牌、排序与自定义日期区间", async () => {
    const user = userEvent.setup();
    render(
      <GenerationSearchBar
        channels={[
          { id: "ch_main", isActive: true, name: "主力生图渠道", slug: "main" },
        ]}
        initialValue=""
      />,
    );

    await user.click(screen.getByRole("button", { name: /筛选/ }));
    await user.selectOptions(
      screen.getByLabelText("按具体渠道筛选"),
      "ch_main",
    );
    expect(mockPush).toHaveBeenLastCalledWith(
      "/admin/generations?channelId=ch_main",
    );

    await user.type(screen.getByLabelText("按 API 令牌筛选"), "prod-bot");
    await user.type(screen.getByLabelText("开始日期"), "2026-12-01");
    await user.type(screen.getByLabelText("结束日期"), "2026-12-09");
    await user.click(screen.getByRole("button", { name: "应用高级筛选" }));

    expect(mockPush).toHaveBeenLastCalledWith(
      "/admin/generations?token=prod-bot&range=custom&from=2026-12-01&to=2026-12-09",
    );
  });

  it("展示已激活筛选 Chips 并支持单项移除与一键重置", async () => {
    const user = userEvent.setup();
    render(
      <GenerationSearchBar
        channels={[
          { id: "ch_1", isActive: true, name: "极速渠道", slug: "fast" },
        ]}
        channelId="ch_1"
        initialValue="cat"
        model="gpt-image"
        pageSize={50}
        status="FAILED"
      />,
    );

    expect(screen.getByText("渠道: 极速渠道")).toBeInTheDocument();
    expect(screen.getByText("模型: gpt-image")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "移除筛选 模型: gpt-image" }));
    expect(mockPush).toHaveBeenLastCalledWith(
      "/admin/generations?q=cat&status=FAILED&channelId=ch_1&pageSize=50",
    );

    await user.click(screen.getByRole("button", { name: "重置筛选" }));
    expect(mockPush).toHaveBeenLastCalledWith("/admin/generations?pageSize=50");
  });

  it("外部筛选 props 更新时自动同步输入框内容", () => {
    const { rerender } = render(
      <GenerationSearchBar initialValue="" model="" user="" />,
    );

    rerender(
      <GenerationSearchBar
        initialValue="sunset"
        model="sora-2"
        user="bob@example.com"
      />,
    );

    expect(screen.getByLabelText("综合搜索关键词")).toHaveValue("sunset");
    expect(screen.getByLabelText("按模型名称筛选")).toHaveValue("sora-2");
    expect(screen.getByLabelText("按用户筛选")).toHaveValue("bob@example.com");
  });
});
