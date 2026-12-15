import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockRefresh = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    refresh: mockRefresh,
  }),
}));

import { ChannelManager } from "@/components/admin/channel-manager";

describe("ChannelManager", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        json: async () => ({
          data: {
            models: [{ id: "qwen-image", imageLikely: true }],
          },
        }),
        ok: true,
      })),
    );
  });

  const channel = {
    apiKeyConfigured: true, baseUrl: "https://provider.example.com/v1", creditCost: 10,
    defaultModel: "gpt-image-2.6", id: "channel_1", isActive: true,
    models: ["gpt-image-2.6", "gpt-image-2"], name: "主渠道", slug: "main-channel", sortOrder: 0, videoCreditCost: 20,
  };

  it("GIF 默认不开通，按模型显式启用，校验帧数、加价并显示实际报价", async () => {
    const save = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ data: { channels: [channel] } }));
    vi.stubGlobal("fetch", save);
    render(<ChannelManager initialChannels={[channel]} />);
    fireEvent.click(screen.getByRole("button", { name: "编辑 主渠道" }));
    const toggle = screen.getByRole("checkbox", { name: "允许 gpt-image-2.6 生成 GIF" });
    expect(toggle).not.toBeChecked();
    expect(screen.getByText("10 + 4 × 5 = 30 积分")).toBeInTheDocument();
    fireEvent.click(toggle);
    const frames = screen.getByLabelText("GIF 默认帧数");
    const extra = screen.getByLabelText("GIF 每帧加价（积分）");
    const submit = screen.getByRole("button", { name: "保存修改" });
    fireEvent.change(frames, { target: { value: "25" } });
    expect(submit).toBeDisabled();
    fireEvent.change(frames, { target: { value: "6" } });
    fireEvent.change(extra, { target: { value: "-1" } });
    expect(submit).toBeDisabled();
    fireEvent.change(extra, { target: { value: "7" } });
    expect(screen.getByText("10 + 6 × 7 = 52 积分")).toBeInTheDocument();
    fireEvent.click(submit);
    await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
    const payload = JSON.parse(String(save.mock.calls[0][1]?.body));
    expect(payload).toMatchObject({ gifModels: ["gpt-image-2.6"], gifFrameCount: 6, gifFrameCreditCost: 7 });
    expect(payload).not.toHaveProperty("apiKey");
  });

  it("撤销普通模型时不残留该模型的 GIF 授权，保留渠道原帧价", async () => {
    const save = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ data: { channels: [channel] } }));
    vi.stubGlobal("fetch", save);
    render(<ChannelManager initialChannels={[{ ...channel, gifModels: ["gpt-image-2"], gifFrameCount: 8, gifFrameCreditCost: 3 }]} />);
    fireEvent.click(screen.getByRole("button", { name: "编辑 主渠道" }));
    expect(screen.getByRole("checkbox", { name: "允许 gpt-image-2 生成 GIF" })).toBeChecked();
    fireEvent.click(screen.getByRole("checkbox", { name: "gpt-image-2" }));
    expect(screen.queryByRole("checkbox", { name: "允许 gpt-image-2 生成 GIF" })).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: "gpt-image-2" }));
    expect(screen.getByRole("checkbox", { name: "允许 gpt-image-2 生成 GIF" })).not.toBeChecked();
    fireEvent.click(screen.getByRole("checkbox", { name: "gpt-image-2" }));
    fireEvent.click(screen.getByRole("button", { name: "保存修改" }));
    await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
    expect(JSON.parse(String(save.mock.calls[0][1]?.body))).toMatchObject({
      gifModels: [], gifFrameCount: 8, gifFrameCreditCost: 3, models: ["gpt-image-2.6"],
    });
  });

  it("编辑渠道时用弹窗展示，并用已保存渠道 id 拉取模型", async () => {
    const user = userEvent.setup();

    render(
      <ChannelManager
        initialChannels={[
          {
            apiKeyConfigured: true,
            baseUrl: "https://provider.example.com/v1",
            creditCost: 5,
            defaultModel: "qwen-image",
            id: "channel_1",
            isActive: true,
            models: ["qwen-image"],
            name: "主渠道",
            slug: "main-channel",
            sortOrder: 0,
            videoCreditCost: 20,
          },
        ]}
      />,
    );

    await user.click(screen.getByRole("button", { name: "编辑 主渠道" }));

    const dialog = screen.getByRole("dialog", { name: "编辑渠道: 主渠道" });
    expect(dialog.parentElement?.parentElement).toBe(document.body);

    await user.click(screen.getByRole("button", { name: "拉取" }));

    await waitFor(() => {
      expect(fetch).toHaveBeenCalledWith(
        "/api/provider-models/probe",
        expect.objectContaining({
          body: JSON.stringify({
            apiKey: null,
            baseUrl: "https://provider.example.com/v1",
            channelId: "channel_1",
          }),
        }),
      );
    });
  });
});
