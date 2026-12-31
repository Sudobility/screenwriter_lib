import { useEffect, useReducer, useState } from "react";
import { useScreenwriter } from "../react";
import type { ScriptEditorHost } from "@sudobility/writing_core";
import { storyboardList } from "./storyboards";

/** A displayable URI for image bytes, and how to give it back. */
export interface ThumbnailUri {
  uri: string;
  release(): void;
}

export interface StoryboardThumbnailOptions {
  /**
   * Turns a frame's PNG bytes into something an image can show. Left out, it is a browser object URL. React Native's
   * `Blob` cannot be built from bytes, so an RN host passes its own (`bytesToUri` from `@sudobility/ui/components`,
   * which gives a base64 `data:` URI).
   */
  toUri?: (bytes: Uint8Array, mime: string) => ThumbnailUri;
}

const objectUrl = (bytes: Uint8Array, mime: string): ThumbnailUri => {
  const uri = URL.createObjectURL(
    new Blob([new Uint8Array(bytes)], { type: mime }),
  );
  return { uri, release: () => URL.revokeObjectURL(uri) };
};

/**
 * Thumbnails for every scene that has at least one shot with a storyboard, keyed by sceneId — the scene
 * heading's element id, so the script editor's `SceneThumbnailGutter` can anchor a marker to the heading. The thumbnail
 * is the first drawn frame of the scene's first shot that has one; the frame's PNG is fetched with that shot's id as
 * the image subject. URIs are released when they change or the component unmounts; recomputes on model changes.
 * `options.toUri` (read when a fetch starts) chooses how bytes become a URI: one hook for web and React Native.
 */
export function useStoryboardThumbnails(
  host: ScriptEditorHost | null,
  documentId: string,
  options?: StoryboardThumbnailOptions,
): ReadonlyMap<string, { src: string }> {
  const sw = useScreenwriter();
  const toUri = options?.toUri ?? objectUrl;
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!host) return;
    return host.subscribe(() => bump());
  }, [host]);

  // scene heading id → { shotId, imageId } of the first frame of the scene's first storyboarded shot, recomputed each
  // render (so a model change refreshes it). Stringified into a stable key so the fetch effect only re-runs on change.
  const pairs: (readonly [string, { shotId: string; imageId: string }])[] = [];
  if (host) {
    const seen = new Set<string>();
    for (const item of storyboardList(host)) {
      const first = item.storyboard.images[0]?.id;
      if (!first || seen.has(item.sceneId)) continue;
      seen.add(item.sceneId);
      pairs.push([item.sceneId, { shotId: item.shotId, imageId: first }]);
    }
  }
  const key = pairs
    .map(([s, { shotId, imageId }]) => `${s}:${shotId}:${imageId}`)
    .join(",");

  const [urls, setUrls] = useState<ReadonlyMap<string, { src: string }>>(
    new Map(),
  );
  useEffect(() => {
    if (!host || pairs.length === 0) {
      setUrls(new Map());
      return;
    }
    let active = true;
    const made: ThumbnailUri[] = [];
    const release = () => made.forEach((m) => m.release());
    void (async () => {
      const entries = await Promise.all(
        pairs.map(async ([sceneId, { shotId, imageId }]) => {
          const flow = sw.createProductionImages(
            documentId,
            "storyboard",
            shotId,
          );
          const bytes = await flow.image(imageId).catch(() => null);
          if (!bytes) return null;
          const made1 = toUri(new Uint8Array(bytes), "image/png");
          made.push(made1);
          return [sceneId, { src: made1.uri }] as const;
        }),
      );
      if (!active) {
        release();
        return;
      }
      setUrls(
        new Map(
          entries.filter((e): e is readonly [string, { src: string }] => !!e),
        ),
      );
    })();
    return () => {
      active = false;
      release();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sw, documentId, host, key]);

  return urls;
}
