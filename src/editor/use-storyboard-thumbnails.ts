import { useEffect, useReducer, useState } from "react";
import { useScreenwriter } from "../react";
import type { ScriptEditorHost } from "@sudobility/writing_core";
import { storyboardList } from "./storyboards";

/**
 * Blob-URL thumbnails for every scene that has at least one shot with a storyboard, keyed by sceneId — the scene
 * heading's element id, so the script editor's `SceneThumbnailGutter` can anchor a marker to the heading. The thumbnail
 * is the first drawn frame of the scene's first shot that has one; the frame's PNG is fetched with that shot's id as
 * the image subject. URLs are revoked when they change or the component unmounts; recomputes on model changes.
 */
export function useStoryboardThumbnails(
  host: ScriptEditorHost | null,
  documentId: string,
): ReadonlyMap<string, { src: string }> {
  const sw = useScreenwriter();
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
  const key = pairs.map(([s, { shotId, imageId }]) => `${s}:${shotId}:${imageId}`).join(",");

  const [urls, setUrls] = useState<ReadonlyMap<string, { src: string }>>(new Map());
  useEffect(() => {
    if (!host || pairs.length === 0) {
      setUrls(new Map());
      return;
    }
    let active = true;
    const made: string[] = [];
    void (async () => {
      const entries = await Promise.all(
        pairs.map(async ([sceneId, { shotId, imageId }]) => {
          const flow = sw.createProductionImages(documentId, "storyboard", shotId);
          const bytes = await flow.image(imageId).catch(() => null);
          if (!bytes) return null;
          const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: "image/png" }));
          made.push(url);
          return [sceneId, { src: url }] as const;
        }),
      );
      if (!active) {
        made.forEach(URL.revokeObjectURL);
        return;
      }
      setUrls(new Map(entries.filter((e): e is readonly [string, { src: string }] => !!e)));
    })();
    return () => {
      active = false;
      made.forEach(URL.revokeObjectURL);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sw, documentId, host, key]);

  return urls;
}
