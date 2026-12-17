import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { AuthForm } from "@/components/marketing/auth-form";

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("注册表单", () => {
  it("支持预填邀请码，方便公开领取后直接注册", () => {
    render(<AuthForm mode="register" initialInviteCode="ABCD1234" />);

    expect(screen.getByDisplayValue("ABCD1234")).toBeInTheDocument();
  });

  it("注册模式展示第三方登录入口，授权链接携带邀请码", () => {
    render(
      <AuthForm
        mode="register"
        initialInviteCode="ABCD1234"
        oauthProviders={[{ displayName: "LinuxDo", type: "linuxdo" }]}
      />,
    );

    expect(screen.getByText("或使用第三方登录")).toBeInTheDocument();
    const link = screen.getByRole("link", { name: /使用 LinuxDo 登录/ });
    expect(link).toHaveAttribute(
      "href",
      "/api/auth/oauth/linuxdo?inviteCode=ABCD1234",
    );
  });

  it("登录模式更新折叠邀请码后授权链接同步携带", async () => {
    const user = userEvent.setup();
    render(
      <AuthForm
        mode="login"
        oauthProviders={[{ displayName: "LinuxDo", type: "linuxdo" }]}
      />,
    );

    await user.click(screen.getByText(/需要邀请码？/));
    const input = screen.getByPlaceholderText("请输入邀请码");
    await user.type(input, "invite-1");

    const link = screen.getByRole("link", { name: /使用 LinuxDo 登录/ });
    expect(link).toHaveAttribute(
      "href",
      "/api/auth/oauth/linuxdo?inviteCode=invite-1",
    );
  });
});

describe("从作品显式进入登录时只携作品 ID", () => {
  it.each([
    ["work_A-1", "/create?remix=work_A-1"],
    [null, "/admin"],
    ["/other", "/admin"],
  ])("密码登录后走固定站内页面：%s", async (id, destination) => {
    const user = userEvent.setup();
    const fetcher = vi.fn().mockResolvedValue({
      ok: true, json: async () => ({ data: { user: { role: "admin" } } }),
    });
    vi.stubGlobal("fetch", fetcher);
    render(<AuthForm mode="login" remixWorkId={id} />);
    await user.type(screen.getByLabelText("邮箱"), "tester@example.com");
    await user.type(screen.getByLabelText("密码"), "fixture-password");
    await user.click(screen.getByRole("button", { name: "登录进入创作台" }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith(destination));
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0][0]).toBe("/api/auth/login");
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({
      email: "tester@example.com", password: "fixture-password",
    });
  });

  it("第三方登录携带 ID；注册不误继承做同款意图", () => {
    const providers = [{ displayName: "LinuxDo", type: "linuxdo" }];
    const { rerender } = render(<AuthForm mode="login" remixWorkId="work_A-1" oauthProviders={providers} />);
    expect(screen.getByRole("link", { name: /LinuxDo/ })).toHaveAttribute(
      "href", "/api/auth/oauth/linuxdo?remix=work_A-1",
    );
    rerender(<AuthForm mode="register" remixWorkId="work_A-1" oauthProviders={providers} />);
    expect(screen.getByRole("link", { name: /LinuxDo/ })).toHaveAttribute("href", "/api/auth/oauth/linuxdo");
  });
});
