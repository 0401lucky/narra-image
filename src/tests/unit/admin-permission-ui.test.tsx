import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { check, push, refresh, redirect } = vi.hoisted(() => ({
  check: vi.fn(),
  push: vi.fn(),
  refresh: vi.fn(),
  redirect: vi.fn(() => { throw new Error("redirect"); }),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/admin/users",
  useRouter: () => ({ push, refresh }),
  redirect,
}));
vi.mock("@/lib/server/current-user", () => ({ requireAdminRecord: check }));

import { requireAdminPage } from "@/app/admin/require-admin-page";
import { AdminFrame } from "@/components/admin/admin-frame";
import { ADMIN_COMMAND_ITEMS } from "@/components/admin/constants";
import { canOpenAdminPage, firstAdminPage } from "@/components/admin/page-access";
import type { AdminUserCardData } from "@/components/admin/user-admin-card";
import { PERMISSION_GROUPS } from "@/components/admin/users/constants";
import { UsersManagementBoard } from "@/components/admin/users/users-management-board";
import { ADMIN_PERMISSIONS, type AdminAccess } from "@/lib/admin-permissions";

const owner: AdminAccess = { isSuperAdmin: true, adminPermissions: [] };
const readOnly: AdminAccess = { isSuperAdmin: false, adminPermissions: ["users.read"] };
const cleaner: AdminAccess = { isSuperAdmin: false, adminPermissions: ["storage.cleanup"] };

const ordinary: AdminUserCardData = {
  adminAccessVersion: 0,
  adminPermissions: [],
  banned: false,
  bannedAt: null,
  createdAt: "2026-01-01T00:00:00Z",
  credits: 90,
  email: "member@example.invalid",
  generationCount: 2,
  id: "member",
  isSuperAdmin: false,
  nickname: null,
  role: "user",
};
const delegated: AdminUserCardData = {
  ...ordinary,
  id: "reviewer",
  email: "reviewer@example.invalid",
  adminAccessVersion: 3,
  adminPermissions: ["works.review"],
  role: "admin",
};
const self: AdminUserCardData = {
  ...ordinary,
  id: "self",
  email: "owner@example.invalid",
  role: "admin",
  isSuperAdmin: true,
};

function showBoard(view: "table" | "card", access = owner) {
  render(
    <UsersManagementBoard
      access={access}
      currentAdminId="self"
      filters={{ auth: "", q: "", role: "", sort: "newest", status: "", view }}
      totalCount={3}
      users={[ordinary, delegated, self]}
    />,
  );
}

const send = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", send);
});
afterEach(() => vi.unstubAllGlobals());

describe("管理员权限配置", () => {
  it("只显示可委派的权限，各分组完整且无重复", () => {
    const keys = PERMISSION_GROUPS.flatMap(({ keys }) => [...keys]);
    expect(keys.sort()).toEqual([...ADMIN_PERMISSIONS].sort());
  });

  it.each(["table", "card"] as const)("%s 新授权默认空选，调账联动查看用户，带版本保存", async (view) => {
    const user = userEvent.setup();
    showBoard(view);
    expect(screen.queryByRole("button", { name: /编辑权限 owner/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /删除用户 reviewer/ })).not.toBeInTheDocument();
    const trigger = screen.getByRole("button", { name: /设为管理员 member/ });
    await user.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "设为管理员" });
    expect(dialog).toHaveFocus();
    expect(within(dialog).queryAllByRole("checkbox", { checked: true })).toHaveLength(0);
    const save = within(dialog).getByRole("button", { name: "确认授权" });
    expect(save).toBeDisabled();
    await user.click(within(dialog).getByRole("checkbox", { name: "调整用户积分" }));
    const read = within(dialog).getByRole("checkbox", { name: "查看用户" });
    expect(read).toBeChecked();
    expect(read).toBeDisabled();
    expect(screen.getByText(/已自动选中/)).toBeInTheDocument();
    send.mockResolvedValueOnce(Response.json({ data: { user: { id: ordinary.id, role: "ADMIN" } } }));
    await user.click(save);
    expect(send).toHaveBeenCalledWith("/api/admin/users/member/role", expect.objectContaining({
      method: "PATCH",
      body: JSON.stringify({ role: "ADMIN", permissions: ["users.read", "users.credits"], version: 0 }),
    }));
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it("可单独为已有管理员追加图片清理，不隐式授予系统设置", async () => {
    const user = userEvent.setup();
    showBoard("card");
    await user.click(screen.getByRole("button", { name: /编辑权限 reviewer/ }));
    const cleanup = screen.getByRole("checkbox", { name: "图片清理" });
    expect(cleanup).not.toBeChecked();
    await user.click(cleanup);
    expect(screen.getByRole("checkbox", { name: "审核作品" })).toBeChecked();
    send.mockResolvedValueOnce(Response.json({ data: { user: { id: delegated.id, role: "ADMIN" } } }));
    await user.click(screen.getByRole("button", { name: "保存权限" }));
    expect(send).toHaveBeenCalledWith("/api/admin/users/reviewer/role", expect.objectContaining({
      method: "PATCH",
      body: JSON.stringify({ role: "ADMIN", permissions: ["works.review", "storage.cleanup"], version: 3 }),
    }));
  });

  it("已有权限如实回填，清空不能保存，冲突保留编辑，撤销需确认", async () => {
    const user = userEvent.setup();
    showBoard("table");
    await user.click(screen.getByRole("button", { name: /编辑权限 reviewer/ }));
    const work = screen.getByRole("checkbox", { name: "审核作品" });
    expect(work).toBeChecked();
    expect(screen.getAllByRole("checkbox", { checked: true })).toHaveLength(1);
    const save = screen.getByRole("button", { name: "保存权限" });
    expect(save).toBeDisabled();
    await user.click(work);
    expect(save).toBeDisabled();
    await user.click(screen.getByRole("checkbox", { name: "查看用户" }));
    send.mockResolvedValueOnce(Response.json({ error: "权限已被更新" }, { status: 409 }));
    await user.click(save);
    expect(await screen.findByRole("alert")).toHaveTextContent("权限已被更新");
    expect(screen.getByRole("checkbox", { name: "查看用户" })).toBeChecked();
    expect(send).toHaveBeenCalledWith("/api/admin/users/reviewer/role", expect.objectContaining({
      body: JSON.stringify({ role: "ADMIN", permissions: ["users.read"], version: 3 }),
    }));
    await user.click(screen.getByRole("button", { name: "撤销管理员" }));
    expect(send).toHaveBeenCalledTimes(1);
    await user.keyboard("{Escape}");
    expect(screen.getByRole("checkbox", { name: "查看用户" })).toBeChecked();
    await user.click(screen.getByRole("button", { name: "撤销管理员" }));
    send.mockResolvedValueOnce(Response.json({ data: { user: { id: delegated.id, role: "USER" } } }));
    await user.click(screen.getByRole("button", { name: "确认撤销" }));
    expect(send).toHaveBeenLastCalledWith("/api/admin/users/reviewer/role", expect.objectContaining({
      body: JSON.stringify({ role: "USER", permissions: [], version: 3 }),
    }));
  });

  it.each(["table", "card"] as const)("%s 受限管理员无权授予、改权、删号或修改其他管理员资产", async (view) => {
    showBoard(view, {
      isSuperAdmin: false, adminPermissions: ["users.read", "users.ban", "users.credits"],
    });
    expect(screen.queryByRole("button", { name: /设为管理员|编辑权限|删除用户/ })).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /封禁用户/ })).toHaveLength(1);
    expect(screen.getAllByRole("spinbutton", { name: "调整积分数量" })).toHaveLength(1);
  });

  it("只读用户档案不出现跨模块记录和链接", async () => {
    const user = userEvent.setup();
    showBoard("card", readOnly);
    expect(screen.queryByRole("button", { name: /封禁用户|增加积分/ })).not.toBeInTheDocument();
    send.mockResolvedValueOnce(Response.json({
      data: { user: { ...ordinary, counts: { generations: 0, canvases: 0, contentReviews: 10 } } },
    }));
    await user.click(screen.getAllByRole("button", { name: "档案" })[0]);
    await screen.findByText("身份与准入来源");
    expect(screen.queryByText(/邀请码|最近签到|名下 API Key|风控拦截|最近生成任务/)).not.toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("受限后台入口", () => {
  it("页面按权限跳转，无权限时不进入任何模块", async () => {
    expect(ADMIN_COMMAND_ITEMS.every(({ href }) => canOpenAdminPage(owner, href))).toBe(true);
    expect(canOpenAdminPage(owner, "/admin/unknown")).toBe(false);
    expect(firstAdminPage({ ...readOnly, adminPermissions: [] })).toBe("/");
    check.mockResolvedValue(readOnly);
    await expect(requireAdminPage("/admin")).rejects.toThrow("redirect");
    expect(redirect).toHaveBeenCalledWith("/admin/users");
    await expect(requireAdminPage("/admin/settings")).rejects.toThrow("redirect");
    await expect(requireAdminPage("/admin/users")).resolves.toBe(readOnly);
  });

  it("仅有图片清理权限时，桌面、移动和快捷跳转直达独立页面而非系统设置", async () => {
    const user = userEvent.setup();
    expect(firstAdminPage(cleaner)).toBe("/admin/storage-cleanup");
    expect(canOpenAdminPage(cleaner, "/admin/storage-cleanup?job=1")).toBe(true);
    expect(canOpenAdminPage(cleaner, "/admin/settings")).toBe(false);
    expect(canOpenAdminPage(cleaner, "/admin/settings/storage")).toBe(false);
    check.mockResolvedValue(cleaner);
    await expect(requireAdminPage("/admin/settings/storage")).rejects.toThrow("redirect");
    expect(redirect).toHaveBeenCalledWith("/admin/storage-cleanup");
    render(<AdminFrame access={cleaner} currentUser={{ id: "cleaner" }}>Test</AdminFrame>);
    expect(screen.getByRole("link", { name: "图片清理" })).toHaveAttribute("href", "/admin/storage-cleanup");
    expect(screen.queryByRole("link", { name: "系统设置" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "打开导航菜单" }));
    const mobile = screen.getByRole("dialog", { name: "后台导航抽屉" });
    expect(within(mobile).getByRole("link", { name: "图片清理" })).toHaveAttribute("href", "/admin/storage-cleanup");
    expect(within(mobile).queryByRole("link", { name: "系统设置" })).not.toBeInTheDocument();
    await user.keyboard("{Escape}{Control>}k{/Control}");
    const palette = await screen.findByRole("dialog", { name: "后台快捷跳转面板" });
    expect(within(palette).getAllByRole("button")).toHaveLength(1);
    await user.click(within(palette).getByRole("button", { name: /图片清理/ }));
    expect(push).toHaveBeenCalledWith("/admin/storage-cleanup");
  });

  it("侧栏、移动菜单、状态链接和快捷跳转使用同一白名单", async () => {
    const user = userEvent.setup();
    render(
      <AdminFrame
        access={readOnly}
        currentUser={{ id: "viewer" }}
        shellSummary={{ statusHref: "/admin/settings/channels", statusLabel: "就绪", statusTone: "healthy" }}
      >
        Test
      </AdminFrame>,
    );
    expect(screen.getByRole("link", { name: "用户管理" })).toHaveAttribute("href", "/admin/users");
    expect(screen.queryByRole("link", { name: /图片清理|系统设置|生图渠道|就绪|控制台概览/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "打开导航菜单" }));
    const mobile = screen.getByRole("dialog", { name: "后台导航抽屉" });
    expect(within(mobile).getByRole("link", { name: "用户管理" })).toBeInTheDocument();
    expect(within(mobile).queryByRole("link", { name: "系统设置" })).not.toBeInTheDocument();
    await user.keyboard("{Escape}{Control>}k{/Control}");
    const palette = await screen.findByRole("dialog", { name: "后台快捷跳转面板" });
    expect(within(palette).getAllByRole("button")).toHaveLength(1);
    await user.click(within(palette).getByRole("button", { name: /用户管理/ }));
    expect(push).toHaveBeenCalledWith("/admin/users");
  });
});
