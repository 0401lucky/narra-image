import { cleanup, fireEvent, render, screen, waitFor, within, act } from "@testing-library/react";
import { useState } from "react";
import { ImageZoomModal } from "@/components/create/parts/image-zoom-modal";
import { ImageInspector } from "@/components/ui/image-inspector";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const src = "https://media.invalid/original.png";

it("holds the original image after a failed or successful insert and opens the editor only on explicit action", async () => {
  const add = vi.fn()
    .mockReturnValueOnce({ ok: false, reason: "参考图已满" })
    .mockResolvedValueOnce({ ok: true });
  const go = vi.fn();
  const download = vi.fn();
  function Fixture() {
    const [open, setOpen] = useState(false);
    return <><button onClick={() => setOpen(true)}>原图</button><ImageZoomModal src={open ? src : null} onClose={() => setOpen(false)} onUseForEdit={add} onGoToEdit={go} onDownload={download} /></>;
  }
  render(<Fixture />);
  const trigger = screen.getByRole("button", { name: "原图" });
  trigger.focus();
  fireEvent.click(trigger);
  const dialog = await screen.findByRole("dialog", { name: "放大查看" });
  const addButton = within(dialog).getByRole("button", { name: "加入参考图" });
  addButton.focus();
  fireEvent.click(addButton);
  expect(await within(dialog).findByRole("alert")).toHaveTextContent("参考图已满");
  expect(go).not.toHaveBeenCalled();
  expect(addButton).toHaveFocus();
  fireEvent.click(addButton);
  await within(dialog).findByRole("button", { name: "已加入参考图，去编辑" });
  expect(addButton).toHaveFocus();
  expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
  expect(go).not.toHaveBeenCalled();
  fireEvent.click(addButton);
  await waitFor(() => expect(dialog).not.toBeInTheDocument());
  await waitFor(() => expect(go).toHaveBeenCalledOnce());
  expect(add).toHaveBeenCalledTimes(2);
  expect(download).not.toHaveBeenCalled();
  expect(trigger).toHaveFocus();
});

it("blocks duplicate add while awaiting the insert receipt", async () => {
  const deferred = Promise.withResolvers<{ ok: true }>();
  const add = vi.fn(() => deferred.promise);
  render(<ImageZoomModal src={src} onClose={vi.fn()} onUseForEdit={add} onDownload={vi.fn()} />);
  const button = await screen.findByRole("button", { name: "加入参考图" });
  fireEvent.click(button);
  fireEvent.click(button);
  expect(add).toHaveBeenCalledOnce();
  await act(async () => deferred.resolve({ ok: true }));
  expect(screen.getByRole("status")).toHaveTextContent("已加入参考图");
});

it("does not focus or unlock the background until close and restores the active trigger", async () => {
  function Fixture() {
    const [open, setOpen] = useState(false);
    return <><button onClick={() => setOpen(true)}>查看</button>{open && <ImageInspector src={src} alt="图" onClose={() => setOpen(false)} disableMotion><button>下载</button></ImageInspector>}</>;
  }
  render(<Fixture />);
  const trigger = screen.getByRole("button", { name: "查看" });
  trigger.focus();
  fireEvent.click(trigger);
  const dialog = await screen.findByRole("dialog");
  const close = within(dialog).getByRole("button", { name: "关闭大图" });
  const download = within(dialog).getByRole("button", { name: "下载" });
  expect(close).toHaveFocus();
  fireEvent.keyDown(download, { key: "Escape", keyCode: 229 });
  expect(dialog).toBeInTheDocument();
  fireEvent.keyDown(close, { key: "Tab", shiftKey: true });
  expect(download).toHaveFocus();
  fireEvent.keyDown(download, { key: "Tab" });
  expect(close).toHaveFocus();
  fireEvent.click(close);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();
});

it("touch browser Back closes only the inspector and doesn't pop a second entry", async () => {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(pointer: coarse)", addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  const initial = location.href;
  const push = vi.spyOn(history, "pushState");
  const back = vi.spyOn(history, "back");
  function Fixture() {
    const [open, setOpen] = useState(false);
    return <><button onClick={() => setOpen(true)}>打开</button>{open && <ImageInspector src={src} alt="图" disableMotion onClose={() => setOpen(false)} />}</>;
  }
  render(<Fixture />);
  fireEvent.click(screen.getByRole("button", { name: "打开" }));
  await screen.findByRole("dialog");
  expect(push).toHaveBeenCalledOnce();
  expect(location.href).toBe(initial);
  history.back();
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(back).toHaveBeenCalledOnce();
  expect(location.href).toBe(initial);
});
