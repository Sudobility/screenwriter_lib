// @vitest-environment happy-dom
import { describe, expect, it, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import type { ScriptEditorHost } from "@sudobility/writing_core";

const image = vi.fn(async (id: string) =>
  id === "bad" ? Promise.reject(new Error("x")) : new Uint8Array([1, 2, 3]),
);
const createProductionImages = vi.fn(() => ({ image }));
const sw = { createProductionImages };
let list: unknown[] = [];

vi.mock("../src/react", () => ({
  useScreenwriter: () => sw,
}));
vi.mock("../src/editor/storyboards", () => ({ storyboardList: () => list }));

import { useStoryboardThumbnails } from "../src/editor/use-storyboard-thumbnails";

const host = { subscribe: () => () => {} } as unknown as ScriptEditorHost;
const item = (sceneId: string, shotId: string, ...images: string[]) => ({
  sceneId,
  shotId,
  storyboard: { images: images.map((id) => ({ id })) },
});

describe("useStoryboardThumbnails", () => {
  beforeEach(() => {
    image.mockClear();
    createProductionImages.mockClear();
  });

  it("makes URIs with the host's toUri and releases them on unmount", async () => {
    list = [
      item("s1", "shot1", "a", "b"),
      item("s1", "shot2", "c"),
      item("s2", "shot3", "bad"),
      item("s3", "shot4", "d"),
    ];
    const release = vi.fn();
    const toUri = vi.fn((bytes: Uint8Array, mime: string) => ({
      uri: `data:${mime};n=${bytes.length}`,
      release,
    }));
    const { result, unmount } = renderHook(() =>
      useStoryboardThumbnails(host, "doc", { toUri }),
    );
    await waitFor(() => expect(result.current.size).toBe(2));
    // First frame of the first storyboarded shot per scene; a frame that fails is left out.
    expect(result.current.get("s1")).toEqual({ src: "data:image/png;n=3" });
    expect(result.current.has("s2")).toBe(false);
    expect(result.current.get("s3")).toEqual({ src: "data:image/png;n=3" });
    expect(createProductionImages).toHaveBeenCalledWith(
      "doc",
      "storyboard",
      "shot1",
    );
    expect(image).toHaveBeenCalledTimes(3);
    expect(release).not.toHaveBeenCalled();
    unmount();
    expect(release).toHaveBeenCalledTimes(2);
  });

  it("defaults to browser object URLs", async () => {
    list = [item("s1", "shot1", "a")];
    const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:one");
    const revoke = vi
      .spyOn(URL, "revokeObjectURL")
      .mockImplementation(() => {});
    const { result, unmount } = renderHook(() =>
      useStoryboardThumbnails(host, "doc"),
    );
    await waitFor(() =>
      expect(result.current.get("s1")).toEqual({ src: "blob:one" }),
    );
    unmount();
    expect(revoke).toHaveBeenCalledWith("blob:one");
    create.mockRestore();
    revoke.mockRestore();
  });
});
