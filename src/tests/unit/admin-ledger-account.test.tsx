import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { db, requireAdminRecord } = vi.hoisted(() => ({
  db: {
    creatorLedger: { findMany: vi.fn(), count: vi.fn() },
    creatorAudit: { findMany: vi.fn(), count: vi.fn() },
    generationImage: { findMany: vi.fn() },
    user: { findMany: vi.fn() },
  },
  requireAdminRecord: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/server/current-user", () => ({ requireAdminRecord }));

import { GET as getLedger } from "@/app/api/admin/benefits/creator/ledger/route";
import { CreatorHistory } from "@/components/admin/benefits/creator-history";

const reader = { isSuperAdmin: false, adminPermissions: ["benefits.manage", "users.read"] };
const owner = { isSuperAdmin: true, adminPermissions: [] };
const restricted = { isSuperAdmin: false, adminPermissions: ["benefits.manage"] };
const first = { id: "author-a", nickname: "同名", email: "alpha@example.test" };
const second = { id: "author-b", nickname: "同名", email: "beta@example.test" };
const unnamed = { id: "author-c", nickname: "  ", email: "gamma@example.test" };

function receipt(id: string, authorId: string, reversalOfId: string | null = null) {
  return {
    id, authorId, reversalOfId, createdAt: new Date("2026-12-14T07:59:00Z"),
    workId: "work-1", ruleId: "IMAGE_PUBLIC", credits: reversalOfId ? -10 : 10, version: 1,
    eventKey: "liker-secret", snapshot: { private: "secret-snapshot" },
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  db.creatorLedger.findMany.mockResolvedValue([
    receipt("rev", first.id, "original"),
    receipt("reward", second.id),
    receipt("original", first.id),
    receipt("other", unnamed.id),
    receipt("historic", "deleted-id"),
  ]);
  db.creatorLedger.count.mockResolvedValue(25);
  db.generationImage.findMany.mockResolvedValue([]);
  db.user.findMany.mockResolvedValue([second, unnamed, first]);
});

afterEach(() => vi.unstubAllGlobals());

describe("激励发放与追回流水的作者账号", () => {
  it("最高管理员只批量读取本页唯一作者，昵称缺省回退邮箱，已删账号只留历史 ID", async () => {
    render(await CreatorHistory({ tab: "ledger", query: { page: "2" }, access: owner }));
    expect(db.user.findMany).toHaveBeenCalledExactlyOnceWith({
      where: { id: { in: [first.id, second.id, unnamed.id, "deleted-id"] } },
      select: { id: true, nickname: true, email: true },
    });
    expect(screen.getAllByText(first.email)).toHaveLength(2);
    expect(screen.getAllByText("作者 ID：author-a")).toHaveLength(2);
    expect(screen.getByText("原流水：original")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "查看作者档案：gamma@example.test" })).toHaveTextContent(unnamed.email);
    const deleted = screen.getByText("作者 ID：账号已删除 · deleted-id").closest("li")!;
    expect(within(deleted).queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "上一页" })).toHaveAttribute("href", "/admin/benefits?page=1&tab=ledger");
  });

  it("同名账号按稳定 ID 打开用户档案，关闭后恢复焦点，重新打开不复用旧权限下的档案", async () => {
    const user = userEvent.setup();
    const fetchDetail = vi.fn()
      .mockResolvedValueOnce(Response.json({ data: { user: {
        ...second, createdAt: "2026-12-10T01:00:00Z", credits: 32, role: "user",
        counts: { generations: 1, canvases: 0, checkInRecords: 0 }, checkIns: [],
      } } }))
      .mockResolvedValueOnce(Response.json({ error: "没有该操作的管理员权限" }, { status: 403 }));
    vi.stubGlobal("fetch", fetchDetail);
    render(await CreatorHistory({ tab: "ledger", query: {}, access: reader }));
    expect(fetchDetail).not.toHaveBeenCalled();
    const trigger = screen.getByRole("button", { name: "查看作者档案：同名（beta@example.test）" });
    await user.click(trigger);
    expect(fetchDetail.mock.calls[0][0]).toBe("/api/admin/users/author-b");
    const dialog = await screen.findByRole("dialog", { name: "同名" });
    expect(dialog).toHaveTextContent("账号 ID：author-b · beta@example.test");
    expect(dialog).not.toHaveTextContent("最近生成任务");
    await user.keyboard("{Escape}");
    expect(trigger).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("没有该操作的管理员权限");
    expect(screen.getByRole("dialog")).not.toHaveTextContent("当前积分");
  });

  it("只有激励权限的委派管理员不读用户，不在服务端页面泄露昵称、邮箱或账号存在状态", async () => {
    const html = renderToStaticMarkup(await CreatorHistory({ tab: "ledger", query: {}, access: restricted }));
    expect(db.user.findMany).not.toHaveBeenCalled();
    expect(html).toContain("作者 ID：author-b");
    expect(html).toContain("作者 ID：deleted-id");
    expect(html).not.toMatch(/同名|example\.test|查看作者档案|账号已删除|liker-secret|secret-snapshot/);
  });

  it("账号批量读取失败不误报已删除，不阻断流水或泄露错误", async () => {
    db.user.findMany.mockRejectedValueOnce(new Error("secret database error"));
    render(await CreatorHistory({ tab: "ledger", query: {}, access: reader }));
    expect(screen.getByRole("status")).toHaveTextContent("作者账号暂时无法加载");
    expect(screen.getByText("作者 ID：author-b")).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/账号已删除|secret database error/);
    expect(screen.queryByRole("button", { name: /查看作者档案/ })).not.toBeInTheDocument();
  });

  it("空页、无效筛选与审计页不查询作者", async () => {
    db.creatorLedger.findMany.mockResolvedValue([]);
    db.creatorAudit.findMany.mockResolvedValue([]);
    db.creatorAudit.count.mockResolvedValue(0);
    await CreatorHistory({ tab: "ledger", query: {}, access: owner });
    await CreatorHistory({ tab: "ledger", query: { includeUsers: "true" }, access: restricted });
    await CreatorHistory({ tab: "audit", query: {}, access: owner });
    expect(db.user.findMany).not.toHaveBeenCalled();
  });

  it("即使最高管理员访问通用流水 API 也不附带账号信息", async () => {
    requireAdminRecord.mockResolvedValue({ ...owner, id: "owner" });
    const response = await getLedger(new Request("https://example.test/api/admin/benefits/creator/ledger"));
    expect(response.status).toBe(200);
    const body = await response.text();
    expect(body).toContain("author-a");
    expect(body).not.toMatch(/nickname|email|example\.test|liker-secret|secret-snapshot/);
    expect(db.user.findMany).not.toHaveBeenCalled();
  });
});
