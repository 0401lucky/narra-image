import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ImageInspector } from "@/components/ui/image-inspector";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const src = "/test-photo.jpg";

function measure(image: HTMLElement) {
  const stage = image.parentElement!;
  Object.defineProperties(image, { offsetWidth: { value: 300 }, offsetHeight: { value: 200 } });
  Object.defineProperties(stage, { clientWidth: { value: 300 }, clientHeight: { value: 240 } });
  vi.spyOn(stage, "getBoundingClientRect").mockReturnValue(new DOMRect(12, 60, 300, 240));
  fireEvent.load(image);
  return stage;
}

function pointer(image: HTMLElement, type: string, x: number, y: number) {
  const event = new MouseEvent(type, { clientX: x, clientY: y, button: 0, bubbles: true });
  Object.defineProperties(event, { pointerId: { value: 13 }, isPrimary: { value: true } });
  fireEvent(image, event);
}

it("zooms about the chosen image point, clamps keyboard pans and Home fits without closing", async () => {
  const close = vi.fn();
  render(<ImageInspector src={src} alt="画面" onClose={close} disableMotion />);
  const image = await screen.findByRole("img");
  expect(screen.getByRole("button", { name: "放大至两倍查看细节" })).toBeDisabled();
  const stage = measure(image);
  fireEvent.click(image, { clientX: 62, clientY: 170 });
  const fit = screen.getByRole("button", { name: "恢复适应画面" });
  expect(fit).toHaveFocus();
  expect(stage).toHaveAttribute("data-zoomed", "true");
  expect(image.style.getPropertyValue("--lens-x")).toBe("100px");
  expect(image.style.getPropertyValue("--lens-y")).toBe("10px");
  fireEvent.keyDown(fit, { key: "ArrowLeft", shiftKey: true });
  expect(image.style.getPropertyValue("--lens-x")).toBe("150px");
  fireEvent.keyDown(fit, { key: "ArrowDown" });
  expect(image.style.getPropertyValue("--lens-y")).toBe("-38px");
  fireEvent.keyDown(fit, { key: "Home" });
  expect(stage).not.toHaveAttribute("data-zoomed");
  expect(screen.getByRole("img")).toBe(image);
  expect(close).not.toHaveBeenCalled();
});

it("ignores pointer drift until dragging, bounds a drag, and does not turn release into a zoom toggle", async () => {
  render(<ImageInspector src={src} alt="画面" onClose={vi.fn()} disableMotion />);
  const image = await screen.findByRole("img");
  const stage = measure(image);
  fireEvent.click(screen.getByRole("button", { name: "放大至两倍查看细节" }));
  pointer(image, "pointerdown", 80, 80);
  pointer(image, "pointermove", 82, 80);
  expect(image.style.getPropertyValue("--lens-x")).toBe("0px");
  pointer(image, "pointermove", 450, 350);
  expect(image.style.getPropertyValue("--lens-x")).toBe("150px");
  expect(image.style.getPropertyValue("--lens-y")).toBe("80px");
  pointer(image, "pointerup", 450, 350);
  fireEvent.click(image);
  expect(stage).toHaveAttribute("data-zoomed", "true");
  fireEvent.click(image);
  expect(stage).not.toHaveAttribute("data-zoomed");
});

it("leaves action buttons alone and never carries another source's zoom into its replacement", async () => {
  const save = vi.fn(), close = vi.fn();
  const component = (url: string) => <ImageInspector src={url} alt="画面" onClose={close} disableMotion><button onClick={save}>保存</button></ImageInspector>;
  const { rerender } = render(component(src));
  const image = await screen.findByRole("img");
  measure(image);
  fireEvent.click(screen.getByRole("button", { name: "放大至两倍查看细节" }));
  fireEvent.click(screen.getByRole("button", { name: "保存" }));
  expect(save).toHaveBeenCalledOnce();
  expect(image.parentElement).toHaveAttribute("data-zoomed", "true");
  rerender(component("/second.gif"));
  const next = screen.getByRole("img");
  expect(next.parentElement).not.toHaveAttribute("data-zoomed");
  expect(next).toHaveAttribute("src", "/second.gif");
  expect(screen.getByRole("button", { name: "放大至两倍查看细节" })).toBeDisabled();
  expect(close).not.toHaveBeenCalled();
});
