import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { GeneratorStudio } from "@/components/create/generator-studio";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

function studio(prompt: string | null, truncated = false) {
  window.history.replaceState(null, "", "/create?tab=workbench&remix=work_1#editor");
  vi.stubGlobal("fetch", vi.fn());
  render(<GeneratorStudio
    ownerId="remix_owner"
    checkInSummary={{ checkInReward: 50, checkedInToday: false }}
    currentUser={{ credits: 100, role: "user" }}
    remixOffer={{ id: "work_1", prompt, truncated }}
  />);
  return screen.getByRole("textbox", { name: "提示词" });
}

afterEach(() => {
  window.history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
});

describe("guest public-work handoff in the studio", () => {
  it("leaves edits alone while offered and on dismissal; removes only the consumed intent", () => {
    const draft = studio("公开提示词");
    expect(draft).toHaveValue("");
    expect(screen.getByText("公开提示词")).toBeInTheDocument();
    expect(screen.queryByText(/只填入前/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "填入提示词" })).toBeInTheDocument();
    fireEvent.change(draft, { target: { value: "我的草稿" } });
    expect(screen.getByRole("button", { name: "替换当前提示词" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "暂不使用" }));
    expect(draft).toHaveValue("我的草稿");
    expect(screen.queryByRole("region", { name: "精选作品做同款" })).not.toBeInTheDocument();
    expect(location.pathname + location.search + location.hash).toBe("/create?tab=workbench#editor");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("only replaces upon explicit confirmation, focuses the editor and does not generate", async () => {
    const draft = studio("  一张新作品  ");
    fireEvent.change(draft, { target: { value: "未提交的词" } });
    expect(draft).toHaveValue("未提交的词");
    fireEvent.click(screen.getByRole("button", { name: "替换当前提示词" }));
    expect(draft).toHaveValue("  一张新作品  ");
    await waitFor(() => expect(draft).toHaveFocus());
    expect(fetch).not.toHaveBeenCalled();
  });

  it("warns about truncation only when the offer is limited", () => {
    studio("公开提示词", true);
    expect(screen.getByText("只填入前 8000 个字符。")).toBeInTheDocument();
  });

  it("keeps the composer usable without an import action when visibility is revoked", () => {
    const draft = studio(null);
    expect(screen.getByText("这件作品的提示词暂不可用")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /填入提示词|替换当前提示词/ })).not.toBeInTheDocument();
    fireEvent.change(draft, { target: { value: "照常创作" } });
    fireEvent.click(screen.getByRole("button", { name: "知道了" }));
    expect(draft).toHaveValue("照常创作");
    expect(fetch).not.toHaveBeenCalled();
  });
});
