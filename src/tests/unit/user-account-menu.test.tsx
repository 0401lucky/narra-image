import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("next/navigation", () => ({
  usePathname: () => "/create",
  useRouter: () => ({ refresh: vi.fn() }),
}));

import { HOME_MEDIA } from "@/components/marketing/homepage/constants";
import { HomeMotionContext } from "@/components/marketing/homepage/motion-context";
import { UserAccountMenu } from "@/components/marketing/user-account-menu";
import { installHomeMotionEnvironment } from "./helpers/homepage-motion-fixtures";

const account = {
  id: "fixture-viewer",
  credits: 2147483647,
  role: "admin" as const,
  nickname: "用于窄屏回归的长昵称测试账号",
};

function mountMenu() {
  render(
    <>
      <button type="button">前一项</button>
      <UserAccountMenu currentUser={account} />
      <button type="button">后一项</button>
    </>,
  );
  return screen.getByRole("button", { name: "账号菜单" });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("UserAccountMenu", () => {
  it("opens at either end and wraps through enabled actions before returning focus", async () => {
    const user = userEvent.setup();
    const trigger = mountMenu();
    await user.tab();
    await user.tab();
    expect(trigger).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    expect(screen.getByRole("menuitem", { name: "退出登录" })).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("menuitem", { name: "个人中心" })).toHaveFocus();
    await user.keyboard("{End}{ArrowUp}");
    expect(screen.getByRole("menuitem", { name: "管理后台" })).toHaveFocus();
    await user.keyboard("{Home}{ArrowDown}");
    expect(screen.getByRole("menuitem", { name: "API 密钥" })).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(trigger).toHaveFocus();
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("menu")).toBeNull();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("menuitem", { name: "个人中心" })).toHaveFocus();
  });

  it.each([false, true])("allows native Tab traversal outside the menu (shift=%s)", async (shift) => {
    const user = userEvent.setup();
    const trigger = mountMenu();
    await user.tab();
    await user.tab();
    await user.keyboard("{ArrowDown}{End}");
    await user.tab({ shift });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    if (shift) {
      expect(trigger).toHaveFocus();
      await user.tab({ shift: true });
    }
    expect(screen.getByRole("button", { name: shift ? "前一项" : "后一项" })).toHaveFocus();
  });

  it("disables the exiting panel immediately, supports interruption and removes it when settled", async () => {
    const trigger = mountMenu();
    const toggle = () => fireEvent.click(trigger, { detail: 1 });
    toggle();
    const panel = screen.getByRole("menu");
    expect(panel).toHaveTextContent(account.nickname);
    expect(panel.id).toBe(trigger.getAttribute("aria-controls"));
    toggle();
    expect(panel).toHaveAttribute("aria-hidden", "true");
    expect(panel).toHaveAttribute("inert");
    expect(trigger).not.toHaveAttribute("aria-controls");
    toggle();
    expect(screen.getByRole("menu")).not.toHaveAttribute("inert");
    const outside = screen.getByRole("button", { name: "后一项" });
    await userEvent.setup().click(outside);
    expect(outside).toHaveFocus();
    expect(screen.queryByRole("menu")).toBeNull();
    await waitFor(() => expect(document.querySelector('[role="menu"]')).toBeNull());
  });

  it.each(["system", "paused"])("opens fully readable without moving when restricted by %s", (reason) => {
    const env = installHomeMotionEnvironment();
    env.setMedia(HOME_MEDIA.reduced, reason === "system");
    render(
      <HomeMotionContext.Provider value={{
        enabled: false, finePointer: false, pageVisible: true, paused: reason === "paused",
        reducedMotion: false, togglePaused: () => {},
      }}>
        <UserAccountMenu currentUser={{ ...account, role: "user" }} />
      </HomeMotionContext.Provider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "账号菜单" }));
    const menu = screen.getByRole("menu");
    expect(menu).toBeVisible();
    expect(menu.style.transform).not.toMatch(/translate|scale/);
    expect(screen.queryByRole("menuitem", { name: "管理后台" })).toBeNull();
  });
});
