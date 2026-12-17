import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  pathname: vi.fn(() => "/settings"),
  refresh: vi.fn(),
  searchParams: vi.fn(() => new URLSearchParams()),
}));

vi.mock("next/navigation", () => ({
  usePathname: mocks.pathname,
  useRouter: () => ({ push: vi.fn(), refresh: mocks.refresh }),
  useSearchParams: mocks.searchParams,
}));

import { PageTransition } from "@/components/layout/page-transition";
import { RouteProgressBar } from "@/components/layout/route-progress-bar";
import { MobileNav } from "@/components/marketing/mobile-nav";

beforeEach(() => {
  mocks.pathname.mockReturnValue("/settings");
  mocks.searchParams.mockReturnValue(new URLSearchParams());
  mocks.refresh.mockReset();
});

afterEach(() => {
  cleanup();
  document.body.style.overflow = "";
});

describe("PageTransition", () => {
  it("never renders the removed gate overlay and locks viewport on both /create and /video", () => {
    mocks.pathname.mockReturnValue("/video");
    const { container, rerender } = render(
      <PageTransition>
        <div>视频页</div>
      </PageTransition>,
    );

    expect(container.querySelector(".route-transition-gate")).toBeNull();
    expect(container.querySelector(".h-\\[100dvh\\].overflow-hidden")).not.toBeNull();

    mocks.pathname.mockReturnValue("/create");
    rerender(
      <PageTransition>
        <div>创作台</div>
      </PageTransition>,
    );
    expect(container.querySelector(".h-\\[100dvh\\].overflow-hidden")).not.toBeNull();

    mocks.pathname.mockReturnValue("/settings");
    rerender(
      <PageTransition>
        <div>个人中心</div>
      </PageTransition>,
    );
    expect(container.querySelector(".h-\\[100dvh\\].overflow-hidden")).toBeNull();
    expect(container.querySelector(".min-h-screen")).not.toBeNull();
  });

  it("renders admin children cleanly without page-transition-shell", () => {
    mocks.pathname.mockReturnValue("/admin/users");
    const { container } = render(
      <PageTransition>
        <div>管理后台</div>
      </PageTransition>,
    );

    expect(container.querySelector(".page-transition-shell")).toBeNull();
    expect(screen.getByText("管理后台")).toBeInTheDocument();
  });
});

describe("RouteProgressBar", () => {
  it("activates on same-origin route anchor clicks and ignores hash or external links", () => {
    const preventNav = (event: React.MouseEvent<HTMLAnchorElement>) => event.preventDefault();
    const { container } = render(
      <div>
        <RouteProgressBar />
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/works" onClick={preventNav}>
          作品
        </a>
        <a href="#gallery" onClick={preventNav}>
          锚点
        </a>
        <a href="https://example.com" target="_blank" rel="noreferrer" onClick={preventNav}>
          外链
        </a>
      </div>,
    );

    expect(container.querySelector('[data-route-progress="active"]')).toBeNull();

    fireEvent.click(screen.getByRole("link", { name: "锚点" }));
    expect(container.querySelector('[data-route-progress="active"]')).toBeNull();

    fireEvent.click(screen.getByRole("link", { name: "外链" }));
    expect(container.querySelector('[data-route-progress="active"]')).toBeNull();

    fireEvent.click(screen.getByRole("link", { name: "作品" }));
    expect(container.querySelector('[data-route-progress="active"]')).not.toBeNull();
  });
});

describe("DefaultMobileNav portal and accessibility", () => {
  it("portals the drawer to document.body, locks scroll, and closes on Escape", async () => {
    document.body.style.overflow = "auto";

    const { container, unmount } = render(
      <div className="sticky top-0 backdrop-blur-2xl">
        <MobileNav
          currentUser={{
            avatarUrl: null,
            credits: 120,
            id: "user-12345678",
            nickname: "旅人",
            role: "user",
          }}
          links={[
            { href: "/", label: "首页" },
            { href: "/video", label: "视频" },
            { href: "/works", label: "作品" },
          ]}
          activeHref="/video"
          checkInSummary={{ checkInReward: 50, checkedInToday: false }}
        />
      </div>,
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "打开导航菜单" }));
    });

    const dialog = screen.getByRole("dialog", { name: "导航菜单" });
    expect(dialog.closest("[data-default-nav-portal]")?.parentElement).toBe(document.body);
    expect(container.querySelector("[data-default-nav-portal]")).toBeNull();
    expect(document.body.style.overflow).toBe("hidden");
    expect(screen.getByRole("link", { name: "视频" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "个人中心" })).toHaveAttribute("href", "/settings");

    await act(async () => {
      fireEvent.keyDown(document.activeElement ?? document, { key: "Escape" });
    });

    expect(document.body.style.overflow).toBe("auto");
    unmount();
  });
});
