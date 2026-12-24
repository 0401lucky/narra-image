import { act, renderHook } from "@testing-library/react";
import { MAX_REFERENCE_IMAGES } from "@/components/create/constants";
import { useReferenceImages } from "@/components/create/hooks/use-reference-images";

it("reports actual capacity on rapid additions before React rerenders", () => {
  const {result} = renderHook(useReferenceImages);
  const answers: string[] = [];
  act(() => {
    for (let i = 0; i < MAX_REFERENCE_IMAGES + 1; i++) answers.push(result.current.addUrl(`/media/${i}`));
  });
  expect(answers.slice(0, MAX_REFERENCE_IMAGES)).toEqual(Array(MAX_REFERENCE_IMAGES).fill("ok"));
  expect(answers.at(-1)).toBe("exceeded");
  expect(result.current.referenceImages).toHaveLength(MAX_REFERENCE_IMAGES);
  act(() => {
    result.current.removeImage(result.current.referenceImages[0].id);
    expect(result.current.addUrl("/media/next")).toBe("ok");
  });
  expect(result.current.referenceImages.at(-1)?.sourceUrl).toBe("/media/next");
});

it("undo recreates a released file preview and restores its slot exactly once", () => {
  const create = vi.fn().mockReturnValueOnce("blob:before").mockReturnValueOnce("blob:restored");
  const revoke = vi.fn();
  Object.defineProperty(URL, "createObjectURL", { configurable: true, value: create });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: revoke });
  const { result, unmount } = renderHook(useReferenceImages);
  const file = new File(["image"], "middle.png", { type: "image/png" });
  act(() => {
    result.current.addUrl("/first.png");
    result.current.addFiles([file]);
    result.current.addUrl("/last.png");
  });
  const ids = result.current.referenceImages.map((item) => item.id);
  act(() => result.current.removeImage(ids[1]));
  expect(revoke).toHaveBeenCalledWith("blob:before");
  expect(result.current.removedPosition).toBe(2);
  act(() => {
    expect(result.current.undoRemove()).toBe(ids[1]);
    expect(result.current.undoRemove()).toBeNull();
  });
  expect(result.current.referenceImages.map((item) => item.id)).toEqual(ids);
  expect(result.current.referenceImages[1]).toMatchObject({ file, previewUrl: "blob:restored" });
  expect(result.current.removedPosition).toBeNull();
  unmount();
  expect(revoke.mock.calls).toEqual([["blob:before"], ["blob:restored"]]);
});

it("an old undo cannot cross a cleared or replaced draft", () => {
  const { result } = renderHook(useReferenceImages);
  for (const which of ["clear", "replace"] as const) {
    act(() => { result.current.addUrl("/old.png"); });
    act(() => result.current.removeImage(result.current.referenceImages[0].id));
    expect(result.current.removedPosition).toBe(1);
    act(() => {
      if (which === "clear") result.current.clear();
      else result.current.setImages([]);
      result.current.addUrl("/new.png");
      expect(result.current.undoRemove()).toBeNull();
    });
    expect(result.current.referenceImages.map((item) => item.sourceUrl)).toEqual(["/new.png"]);
    act(() => result.current.clear());
  }
});
