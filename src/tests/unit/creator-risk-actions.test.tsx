import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CreatorRiskAction } from "@/components/admin/benefits/creator-risk-action";

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

const send = vi.fn();

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", send);
});
afterEach(() => vi.unstubAllGlobals());

describe("作者风控二次确认", () => {
  it("追回显示作者、来源、作品及原额；取消不扣减；空说明不能发送，确认只上送原流水和说明", async () => {
    const user = userEvent.setup();
    render(<CreatorRiskAction
      kind="reversal" authorId="张三" workId="work01"
      ledgerId="receipt01" credits={27} label="图片首次公开"
    />);
    const open = screen.getByRole("button", { name: "全额追回" });
    await user.click(open);
    const dialog = screen.getByRole("dialog", { name: "全额追回" });
    expect(dialog).toHaveTextContent(/张三/);
    expect(dialog).toHaveTextContent(/work01/);
    expect(dialog).toHaveTextContent(/receipt01/);
    expect(dialog).toHaveTextContent(/图片首次公开 · −27 分/);
    await user.click(within(dialog).getByRole("button", { name: "取消" }));
    await user.click(open);
    const confirm = screen.getByRole("button", { name: "确认扣减 27 分" });
    await user.click(confirm);
    expect(screen.getByRole("alert")).toHaveTextContent("请填写操作原因");
    expect(send).not.toHaveBeenCalled();
    await user.type(screen.getByRole("textbox", { name: "操作原因" }), " 已复核 ");
    send.mockResolvedValueOnce(Response.json({ error: "积分余额不足" }, { status: 409 }));
    await user.click(confirm);
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("积分余额不足"));
    expect(refresh).not.toHaveBeenCalled();
    send.mockResolvedValueOnce(Response.json({ data: { reversalId: "receipt02" } }));
    await user.click(confirm);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(send).toHaveBeenLastCalledWith("/api/admin/benefits/creator/reversal", expect.objectContaining({ method: "POST" }));
    expect(JSON.parse(send.mock.calls[1][1].body)).toEqual({ ledgerId: "receipt01", confirmed: true, reason: "已复核" });
    expect(refresh).toHaveBeenCalledOnce();
  });

  it.each([false, true])("切换资格前说明影响，不经手调余额接口：当前暂停 %s", async (paused) => {
    const user = userEvent.setup();
    const text = paused ? "恢复激励" : "暂停激励";
    render(<CreatorRiskAction kind="suspension" authorId="creator" paused={paused} />);
    await user.click(screen.getByRole("button", { name: text }));
    expect(screen.getByRole("dialog")).toHaveTextContent(paused ? "不补发" : "不影响登录");
    await user.type(screen.getByLabelText("操作原因"), "复核");
    send.mockResolvedValueOnce(Response.json({ data: { paused: !paused } }));
    await user.click(screen.getByRole("button", { name: "确认" + text }));
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
    expect(send).toHaveBeenCalledWith("/api/admin/benefits/creator/suspension", expect.objectContaining({ method: "PATCH" }));
    expect(JSON.parse(send.mock.calls[0][1].body)).toEqual({ authorId: "creator", paused: !paused, reason: "复核" });
  });
});
