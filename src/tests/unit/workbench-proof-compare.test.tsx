import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { WorkbenchResultStage } from "@/components/create/parts/workbench-result-stage";
import type { GenerationItem } from "@/components/create/types";

const record: GenerationItem = {
  id: "folio", status: "succeeded", createdAt: "2026-12-20T10:00:00Z", count: 3,
  creditsSpent: 15, generationType: "text_to_image", providerMode: "built_in", prompt: "墨", model: "demo",
  size: "auto", images: [
    { id: "paper", url: "/paper.jpg", actualWidth: 480, actualHeight: 720 },
    { id: "ink", url: "/ink.jpg", actualWidth: 960, actualHeight: 640 },
    { id: "wash", url: "/wash.jpg", actualWidth: 600, actualHeight: 600 },
  ],
};
function setup(job = record) {
  const user = userEvent.setup();
  const actions = { onZoom: vi.fn(), onDownload: vi.fn(), onRetry: vi.fn(), onCancel: vi.fn(), onAddToReference: vi.fn(), onReuseConfig: vi.fn() };
  const page = (record: GenerationItem, panelVisible = true) => <WorkbenchResultStage record={record} {...actions} panelVisible={panelVisible} />;
  const view = render(page(job));
  return { user, actions, show: (r: GenerationItem, visible = true) => view.rerender(page(r, visible)) };
}

it("在原图节点之间比较，不加载第二份图；分配 A/B、交换、退出再进后保留", async () => {
  const {user, actions} = setup();
  const images = screen.getAllByRole("img");
  const trigger = screen.getByRole("button", {name:"对比校样"});
  const fetch = vi.spyOn(globalThis, "fetch");
  try {
    await user.click(trigger);
    const a = screen.getByRole("combobox",{name:"A 号校样"});
    const b = screen.getByRole("combobox",{name:"B 号校样"});
    expect(a).toHaveFocus();
    expect(a).toHaveValue("paper");
    expect(b).toHaveValue("ink");
    await user.selectOptions(a,"wash");
    await user.selectOptions(b,"wash");
    expect(a).toHaveValue("ink");
    expect(b).toHaveValue("wash");
    expect(within(screen.getByRole("article",{name:"A 号校样 · 第 2 张"})).getByAltText("生成结果 2")).toBe(images[1]);
    expect(within(screen.getByRole("article",{name:"B 号校样 · 第 3 张"})).getByAltText("生成结果 3")).toBe(images[2]);
    expect(screen.getAllByRole("article")).toHaveLength(2);
    await user.keyboard("{Escape}");
    expect(trigger).toHaveFocus();
    expect(screen.getAllByRole("article")).toHaveLength(3);
    await user.click(trigger);
    expect(screen.getByLabelText("A 号校样")).toHaveValue("ink");
    expect(screen.getByLabelText("B 号校样")).toHaveValue("wash");
    expect(document.querySelectorAll("[data-result-frame] img")).toHaveLength(3);
    expect(fetch).not.toHaveBeenCalled();
    Object.values(actions).forEach((callback) => expect(callback).not.toHaveBeenCalled());
  } finally { fetch.mockRestore(); }
});

it("交替时不混帧；指针取消、键盘松开和失去焦点都还原固定画面", async () => {
  const {user} = setup();
  await user.click(screen.getByRole("button",{name:"对比校样"}));
  await user.click(screen.getByRole("button",{name:"交替"}));
  expect(screen.getAllByRole("article")).toHaveLength(1);
  await user.click(screen.getByRole("button",{name:"显示 B"}));
  const visible = () => screen.getByRole("article").getAttribute("data-proof-mark");
  expect(visible()).toBe("B");
  const hold = screen.getByRole("button",{name:"按住看 A"});
  fireEvent.pointerDown(hold,{button:0,pointerId:1,isPrimary:true});
  expect(visible()).toBe("A");
  fireEvent.pointerCancel(hold,{pointerId:1});
  expect(visible()).toBe("B");
  hold.focus();
  await user.keyboard("[Space>]");
  expect(visible()).toBe("A");
  await user.keyboard("[/Space]");
  expect(visible()).toBe("B");
  fireEvent.keyDown(hold,{key:"Enter"});
  expect(visible()).toBe("A");
  act(() => window.dispatchEvent(new Event("blur")));
  expect(visible()).toBe("B");
  await user.click(screen.getByRole("button",{name:"并排"}));
  expect(screen.getAllByRole("article")).toHaveLength(2);
});

it("图像失效时替换不可用的校样；任务切换或只剩一张时自动退出", async () => {
  const {user,show} = setup();
  await user.click(screen.getByRole("button",{name:"对比校样"}));
  const lose = (index:number) => record.images.map((image,i) => i === index ? {...image,availability:"cleaned" as const} : image);
  show({...record, images:lose(0)});
  expect(screen.getByLabelText("A 号校样")).not.toHaveValue("paper");
  expect(screen.getByLabelText("A 号校样")).not.toHaveValue((screen.getByLabelText("B 号校样") as HTMLSelectElement).value);
  expect(screen.queryAllByRole("option",{name:"第 1 张"})).toHaveLength(0);
  show({...record, id:"next"});
  expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  await user.click(screen.getByRole("button",{name:"对比校样"}));
  expect(screen.getByLabelText("A 号校样")).toHaveValue("paper");
  show({...record,id:"next",images:lose(0).slice(0,2)});
  expect(screen.queryByRole("button",{name:/对比/})).not.toBeInTheDocument();
  expect(screen.getByText("图片已清理")).toBeVisible();
});

it("只对成功的可用图组启用，GIF 保留原地址和节点", async () => {
  const {user,show}=setup({...record,status:"pending",images:[]});
  expect(screen.queryByRole("button",{name:"对比校样"})).toBeNull();
  show({...record,images:[record.images[0]]});
  expect(screen.queryByRole("button",{name:"对比校样"})).toBeNull();
  const gifs = record.images.map(x => ({...x,url:x.url.replace(".jpg",".gif")}));
  show({...record,outputFormat:"gif", images:gifs});
  const first = screen.getByAltText("生成结果 1");
  expect(first).toHaveAttribute("src","/paper.gif");
  await user.click(screen.getByRole("button",{name:"对比校样"}));
  await user.click(screen.getByRole("button",{name:"交替"}));
  await user.click(screen.getByRole("button",{name:"显示 B"}));
  await user.click(screen.getByRole("button",{name:"显示 A"}));
  expect(screen.getByAltText("生成结果 1")).toBe(first);
});
