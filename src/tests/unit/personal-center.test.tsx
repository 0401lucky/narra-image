import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push, refresh: mocks.refresh }),
}));

import { PersonalCenter } from "@/components/settings/personal-center";
import type { SerializedUserCenterData } from "@/components/settings/types";

function buildCenterData(
  overrides: Partial<SerializedUserCenterData> = {},
): SerializedUserCenterData {
  return {
    checkInSummary: {
      checkInReward: 50,
      checkedInToday: false,
    },
    creator: null,
    creditActivities: [
      {
        createdAt: "2026-12-01T08:00:00.000Z",
        delta: 50,
        detail: "签到日期 2026-12-01",
        id: "checkin:1",
        kind: "check_in",
        title: "每日签到奖励",
      },
      {
        createdAt: "2026-12-01T09:00:00.000Z",
        delta: -10,
        detail: "gpt-image-1 × 2",
        id: "job:1",
        kind: "generation",
        title: "文生图消耗",
      },
    ],
    savedProvider: {
      baseUrl: "https://api.custom.example/v1",
      id: "sp-1",
      label: "我的中转站",
      model: "gpt-image-1",
      modelsCount: 3,
      updatedAt: "2026-11-28T10:00:00.000Z",
    },
    security: {
      hasPassword: false,
      linuxdoEnabled: true,
      oauthProvider: "linuxdo",
    },
    stats: {
      activeApiKeys: 2,
      canvasesTotal: 3,
      likedWorksCount: 7,
      totalCheckIns: 12,
      totalCreditsSpent: 140,
      videosTotal: 1,
      worksFeatured: 4,
      worksPending: 1,
      worksTotal: 15,
    },
    user: {
      avatarUrl: "https://cdn.example.com/avatar.png",
      createdAt: "2026-08-10T00:00:00.000Z",
      credits: 320,
      email: "creator@example.com",
      id: "user-abcdef12",
      nickname: "纸上旅人",
      role: "user",
    },
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.body.style.overflow = "";
});

describe("PersonalCenter", () => {
  it("keeps account details, wallet actions and keyboard tab selection available on a narrow layout", async () => {
    const user = userEvent.setup();
    const data = buildCenterData();
    data.user.nickname = "长昵称编辑测试账号abcdefgh";
    data.user.credits = 2147483647;
    render(<PersonalCenter data={data} />);
    expect(screen.getByRole("heading", { name: data.user.nickname })).toBeVisible();
    const credits = screen.getByRole("button", { name: /当前积分.*2147483647/ });
    await user.click(credits);
    expect(credits).toHaveFocus();
    const tab = screen.getByRole("tab", { name: /积分与福利/ });
    expect(tab).toHaveAttribute("aria-selected", "true");
    await user.click(tab);
    await user.keyboard("{End}");
    expect(screen.getByRole("tab", { name: /创作与开发者/ })).toHaveFocus();
    expect(screen.getByRole("tab", { name: /创作与开发者/ })).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: /基本资料/ })).toHaveFocus();
    expect(screen.getByLabelText("创作者昵称")).toHaveValue(data.user.nickname);
  });

  it("saves nickname on form submit, calls router.refresh, and handles avatar removal", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/me/profile" && init?.method === "PATCH") {
        return {
          json: async () => ({
            data: { user: { nickname: "星海绘师" } },
          }),
          ok: true,
        };
      }
      if (url === "/api/me/avatar" && init?.method === "DELETE") {
        return {
          json: async () => ({
            data: { user: { avatarUrl: null } },
          }),
          ok: true,
        };
      }
      return { json: async () => ({}), ok: false };
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<PersonalCenter data={buildCenterData()} />);

    const saveButton = screen.getByRole("button", { name: /已保存最新/ });
    expect(saveButton).toBeDisabled();

    const nicknameInput = screen.getByLabelText("创作者昵称");
    await user.clear(nicknameInput);
    await user.type(nicknameInput, "星海绘师{Enter}");

    await waitFor(() => {
      expect(screen.getByText("个人资料已更新并同步")).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/me/profile",
      expect.objectContaining({
        body: JSON.stringify({ nickname: "星海绘师" }),
        method: "PATCH",
      }),
    );
    expect(mocks.refresh).toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: /恢复默认/ }));
    await waitFor(() => {
      expect(screen.getByText("已恢复默认头像")).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalledWith("/api/me/avatar", { method: "DELETE" });
  });

  it("redeems credit code with Enter key, updates balance/activities, and filters records", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === "/api/me/redeem-codes") {
        return {
          json: async () => ({
            data: { credits: 420, rewardCredits: 100 },
          }),
          ok: true,
        };
      }
      return { json: async () => ({}), ok: false };
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<PersonalCenter data={buildCenterData()} initialTab="credits" />);

    expect(screen.getByText("每日签到奖励")).toBeInTheDocument();
    expect(screen.getByText("文生图消耗")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "生成消耗" }));
    expect(screen.queryByText("每日签到奖励")).not.toBeInTheDocument();
    expect(screen.getByText("文生图消耗")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "全部" }));
    const codeInput = screen.getByLabelText("积分兑换码");
    await user.type(codeInput, "NARRA2026{Enter}");

    await waitFor(() => {
      expect(screen.getByText("兑换成功，已到账 100 积分")).toBeInTheDocument();
    });
    expect(screen.getAllByText("420").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("兑换码到账")).toBeInTheDocument();
    expect(mocks.refresh).toHaveBeenCalled();
  });

  it("lets an OAuth-only user set a password and immediately unlocks LinuxDo unlink modal", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === "/api/me/password") {
        return {
          json: async () => ({
            data: { hasPassword: true, mode: "set" },
          }),
          ok: true,
        };
      }
      if (String(input) === "/api/me/oauth/linuxdo/unlink") {
        return {
          json: async () => ({ data: { unlinked: true } }),
          ok: true,
        };
      }
      return { json: async () => ({}), ok: false };
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<PersonalCenter data={buildCenterData()} initialTab="security" />);

    expect(screen.queryByRole("button", { name: "解绑" })).not.toBeInTheDocument();

    await user.type(screen.getByLabelText("新密码"), "StrongPass123!");
    await user.type(screen.getByLabelText("确认新密码"), "StrongPass123!");
    await user.click(screen.getByRole("button", { name: /保存登录密码/ }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "解绑" })).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "解绑" }));
    const dialog = screen.getByRole("dialog", { name: "解绑 LinuxDo" });
    expect(dialog).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "确认解绑" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalledWith("/api/me/oauth/linuxdo/unlink", { method: "POST" });
  });

  it("displays saved custom provider and clears it after confirmation", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === "/api/me/provider-config") {
        return {
          json: async () => ({ data: { cleared: true, removed: true } }),
          ok: true,
        };
      }
      return { json: async () => ({}), ok: false };
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<PersonalCenter data={buildCenterData()} initialTab="workspace" />);

    expect(screen.getByText("我的中转站")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /清除已保存配置/ }));
    await user.click(screen.getByRole("button", { name: "确认清除" }));

    await waitFor(() => {
      expect(screen.getByText("已清除保存的自定义 API 渠道配置")).toBeInTheDocument();
    });
    expect(screen.queryByText("我的中转站")).not.toBeInTheDocument();
  });

  it("validates invalid avatar file type on client before hitting network", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    render(<PersonalCenter data={buildCenterData()} />);
    const input = screen.getByLabelText("选择头像图片文件") as HTMLInputElement;
    const badFile = new File(["plain"], "note.txt", { type: "text/plain" });

    fireEvent.change(input, { target: { files: [badFile] } });

    await waitFor(() => {
      expect(screen.getByText("头像仅支持 JPG、PNG、WebP 格式")).toBeInTheDocument();
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("创作激励与个人中心刷新", () => {
  function accountWithRewards() {
    const base = buildCenterData();
    const activities = [
      {
        createdAt: "2026-12-01T10:00:00.000Z",
        delta: -2,
        detail: "作品已删除",
        id: "creator:reverse",
        kind: "creator_reversal" as const,
        title: "完整提示词共享 · 异常追回",
      },
      {
        createdAt: "2026-12-01T09:30:00.000Z",
        delta: 2,
        detail: "作品 #fixture",
        id: "creator:grant",
        workId: "fixture",
        kind: "creator_reward" as const,
        title: "完整提示词共享",
      },
    ];
    return buildCenterData({
      creditActivities: [...activities, ...base.creditActivities],
      creator: {
        paused: false,
        today: { earned: 2, reversed: 2 },
        total: { earned: 12, reversed: 2 },
        dailyLimit: 2,
        contributionLimit: 3,
        rules: [{
          label: "完整提示词共享",
          credits: 13,
          description: "仅首次公开时核算",
          todayCount: 1,
          dailyLimit: 3,
          workLimit: null,
          firstPublished: null,
          threshold: null,
          endsAt: null,
        }],
        milestones: {
          items: [{ workId: "fixture", validLikes: 7, next: { threshold: 10, credits: 16 } }],
          next: null,
        },
        history: { items: activities, next: { before: activities[1].createdAt, id: "grant" } },
      },
    });
  }

  it("shows repriced rules separately from historic credits; filters income, reversals and original spending independently", async () => {
    const user = userEvent.setup();
    render(<PersonalCenter data={accountWithRewards()} initialTab="credits" />);
    const summary = screen.getByRole("region", { name: "创作激励" });
    expect(summary).toHaveTextContent("今日额度已用完");
    expect(summary).toHaveTextContent("已追回 2 · 净额 10");
    expect(summary).toHaveTextContent("13 分");
    expect(summary).toHaveTextContent("7 / 10 个有效赞 · 16 分");
    const latest = screen.getByText("近期积分动态").closest(".studio-card")!;
    expect(latest).toHaveTextContent("+2");
    expect(latest).toHaveTextContent("-2");
    await user.click(screen.getByRole("button", { name: "获取与退款" }));
    expect(latest).toHaveTextContent("+2");
    expect(latest).not.toHaveTextContent("异常追回");
    expect(latest).toHaveTextContent("每日签到奖励");
    await user.click(screen.getByRole("button", { name: "生成消耗" }));
    expect(latest).toHaveTextContent("文生图消耗");
    expect(latest).not.toHaveTextContent("完整提示词共享");
    await user.click(screen.getByRole("button", { name: "创作收支" }));
    expect(latest).toHaveTextContent("异常追回");
    expect(latest).not.toHaveTextContent("每日签到奖励");
    expect(latest).not.toHaveTextContent("文生图消耗");
  });

  it("reconciles authoritative refresh after redemption, retains selected tab and does not show another account's receipts", async () => {
    const user = userEvent.setup();
    const first = buildCenterData();
    const { rerender } = render(<PersonalCenter data={first} />);
    await user.click(screen.getByRole("tab", { name: /积分与福利/ }));
    expect(screen.queryByRole("region", { name: "创作激励" })).not.toBeInTheDocument();
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ data: { credits: 420, rewardCredits: 100 } })));
    await user.type(screen.getByLabelText("积分兑换码"), "NARRA2026{Enter}");
    await screen.findByText("兑换码到账");
    const fresh = accountWithRewards();
    fresh.user.credits = 422;
    rerender(<PersonalCenter data={fresh} />);
    expect(screen.getAllByText("422").length).toBeGreaterThan(0);
    expect(screen.queryByText("420")).not.toBeInTheDocument();
    expect(screen.queryByText("兑换码到账")).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "创作激励" })).toBeInTheDocument();
    const second = buildCenterData({ user: { ...first.user, id: "second-user", credits: 32 } });
    rerender(<PersonalCenter data={second} initialTab="credits" />);
    expect(screen.getAllByText("32").length).toBeGreaterThan(0);
    expect(screen.queryByText("422")).not.toBeInTheDocument();
    expect(screen.queryByText("完整提示词共享")).not.toBeInTheDocument();
  });

  it("keeps historical income after shutdown with no promises and loads older signed entries", async () => {
    const user = userEvent.setup();
    const data = accountWithRewards();
    data.creator = {
      ...data.creator!, rules: [], dailyLimit: null, contributionLimit: null, milestones: null,
    };
    const fetchMock = vi.fn(async () => Response.json({ data: {
      view: "history",
      page: {
        items: [{ ...data.creator!.history.items[1], id: "creator:older", title: "首件公开作品", delta: 20 }],
        next: null,
      },
    } }));
    vi.stubGlobal("fetch", fetchMock);
    render(<PersonalCenter data={data} initialTab="credits" />);
    expect(screen.queryByLabelText("当前生效规则")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("今日创作积分进度")).not.toBeInTheDocument();
    await user.click(screen.getByText("创作收支明细"));
    await user.click(screen.getByRole("button", { name: "加载更多" }));
    expect(await screen.findByText("首件公开作品")).toBeInTheDocument();
    expect(screen.getByText("+20")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "加载更多" })).not.toBeInTheDocument();
  });
});
