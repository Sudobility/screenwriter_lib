import type { ScriptEditorHost } from "@sudobility/writing_core";
import type { Screenwriter } from "../screenwriter";
import type { ProductionImageRecord, ScriptElement, ShotStoryboard, StoryboardFromShotResult } from "@sudobility/screenwriter_types";
import { ensureStoryEntity, findStoryEntity } from "./story-info";
import { shotsForScene } from "./shots";

/** The scene a shot belongs to, passed to image generation as context so a frame stays consistent with the script. */
export interface StoryboardScene {
  heading?: string;
  elements: ScriptElement[];
}

const ELEMENT_LABEL: Record<ScriptElement["type"], string> = {
  action: "ACTION",
  character: "CHARACTER",
  parenthetical: "PARENTHETICAL",
  dialogue: "DIALOGUE",
  transition: "TRANSITION",
};

/** The scene as numbered `N| TYPE: text` lines, context for the image so the frame matches the script. */
function numberScene(scene: StoryboardScene): string {
  return scene.elements.map((e, i) => `${i + 1}| ${ELEMENT_LABEL[e.type]}: ${e.text.replace(/\s+/g, " ").trim()}`).join("\n");
}

/**
 * Per-SHOT AI storyboards live on the hidden "Story" entity's `fields.shotStoryboards`, keyed by shot id
 * (`ShotJSON.id`). Each holds a caption, optional instructions and 1..N line-art frames (the PNG bytes live in object
 * storage; the records here are only metadata). Storyboards are line art, independent of the project image style.
 * This replaces the old scene-keyed `fields.sceneStoryboards` (and the older `fields.storyboards`), both dropped on open.
 */
const FIELD = "shotStoryboards";
const LEGACY_FIELDS = ["storyboards", "sceneStoryboards"] as const;

export function getShotStoryboards(host: ScriptEditorHost): Record<string, ShotStoryboard> {
  const raw = findStoryEntity(host)?.fields?.[FIELD];
  return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, ShotStoryboard>) : {};
}

export function getShotStoryboard(host: ScriptEditorHost, shotId: string): ShotStoryboard | null {
  return getShotStoryboards(host)[shotId] ?? null;
}

function writeStoryboards(host: ScriptEditorHost, next: Record<string, ShotStoryboard>): void {
  ensureStoryEntity(host);
  const entity = findStoryEntity(host);
  if (!entity) return;
  host.execute([{ id: "entity.update", params: { entityId: entity.id, patch: { fields: { [FIELD]: next } } } }], { kind: "local-command" });
}

export function setShotStoryboard(host: ScriptEditorHost, shotId: string, storyboard: ShotStoryboard): void {
  writeStoryboards(host, { ...getShotStoryboards(host), [shotId]: storyboard });
}

export function deleteShotStoryboard(host: ScriptEditorHost, shotId: string): void {
  const next = { ...getShotStoryboards(host) };
  delete next[shotId];
  writeStoryboards(host, next);
}

/** Drop the obsolete scene-level / project-style storyboard maps when a document opens (one-off per doc). */
export function clearLegacyStoryboards(host: ScriptEditorHost): void {
  const entity = findStoryEntity(host);
  if (!entity) return;
  const stale = LEGACY_FIELDS.filter(f => entity.fields?.[f] !== undefined);
  if (stale.length === 0) return;
  const patch = Object.fromEntries(stale.map(f => [f, null]));
  host.execute([{ id: "entity.update", params: { entityId: entity.id, patch: { fields: patch } } }], { kind: "local-command" });
}

/** A shot that has a storyboard, with where it sits in the script (scene, shot number, label). */
export interface StoryboardListItem {
  shotId: string;
  sceneId: string;
  sceneHeading: string;
  shotNumber: number;
  label: string;
  storyboard: ShotStoryboard;
}

/** Every shot that has a storyboard, in script order (by scene, then shot within the scene). */
export function storyboardList(host: ScriptEditorHost): StoryboardListItem[] {
  const map = getShotStoryboards(host);
  const out: StoryboardListItem[] = [];
  for (const scene of host.model.scenes()) {
    for (const shot of shotsForScene(host, String(scene.id))) {
      const storyboard = map[shot.id];
      if (storyboard) out.push({ shotId: shot.id, sceneId: String(scene.id), sceneHeading: scene.headingText, shotNumber: shot.number, label: shot.label, storyboard });
    }
  }
  return out;
}

/** The numbered scene as context, plus the shot and the specific frame this image depicts. */
function frameContext(scene: StoryboardScene, shotLabel: string, frameDescription: string): string {
  const base = `${scene.heading ? `${scene.heading}\n\n` : ""}${numberScene(scene)}`;
  return `${base}\n\nThis frame is part of SHOT "${shotLabel}". The frame depicts: ${frameDescription}`;
}

/** The storyboard's caption/instructions, set when the first frame of a shot's storyboard is created. */
export interface StoryboardMeta {
  caption: string;
  instructions?: string;
}

/**
 * Draw ONE line-art frame for a shot and APPEND it to the shot's storyboard (creating it from `meta` the first time,
 * keeping an existing storyboard's caption on later frames). The frame is drawn with the whole numbered scene as
 * context so it stays consistent with the script. Throws if the image could not be generated; nothing is stored on
 * failure. The image subject id is the shot id, so storage is keyed per shot.
 */
export async function generateStoryboardFrame(
  sw: Screenwriter,
  host: ScriptEditorHost,
  documentId: string,
  shotId: string,
  opts: { meta: StoryboardMeta; description: string; scene: StoryboardScene; shotLabel: string; referenceImage?: string },
): Promise<ProductionImageRecord> {
  const flow = sw.createProductionImages(documentId, "storyboard", shotId);
  const made = await flow.generate({
    description: opts.description,
    context: frameContext(opts.scene, opts.shotLabel, opts.description),
    ...(opts.referenceImage ? { referenceImage: opts.referenceImage } : {}),
  });
  const record: ProductionImageRecord = { id: made.id, description: opts.description, styleId: made.styleId };
  const existing = getShotStoryboard(host, shotId);
  const storyboard: ShotStoryboard = existing
    ? { ...existing, images: [...existing.images, record] }
    : {
        caption: opts.meta.caption,
        ...(opts.meta.instructions?.trim() ? { instructions: opts.meta.instructions.trim() } : {}),
        images: [record],
      };
  setShotStoryboard(host, shotId, storyboard);
  return record;
}

/** Read a storyboard frame's PNG from storage as a `data:image/png;base64,…` URL, for use as a reference image. */
export async function storyboardFrameDataUrl(sw: Screenwriter, documentId: string, shotId: string, imageId: string): Promise<string | null> {
  const bytes = await sw.createProductionImages(documentId, "storyboard", shotId).image(imageId).catch(() => null);
  if (!bytes) return null;
  const arr = new Uint8Array(bytes);
  let binary = "";
  for (let i = 0; i < arr.length; i += 8192) binary += String.fromCharCode(...arr.subarray(i, i + 8192));
  return `data:image/png;base64,${btoa(binary)}`;
}

/** Delete one frame's PNG and drop its record; if it was the last frame, remove the shot's storyboard entirely. */
export async function deleteStoryboardImage(sw: Screenwriter, host: ScriptEditorHost, documentId: string, shotId: string, imageId: string): Promise<void> {
  await sw.createProductionImages(documentId, "storyboard", shotId).delete(imageId).catch(() => undefined);
  const existing = getShotStoryboard(host, shotId);
  if (!existing) return;
  const images = existing.images.filter(img => img.id !== imageId);
  if (images.length === 0) deleteShotStoryboard(host, shotId);
  else setShotStoryboard(host, shotId, { ...existing, images });
}

/** Delete every frame's PNG and remove the shot's storyboard entirely. */
export async function removeStoryboard(sw: Screenwriter, host: ScriptEditorHost, documentId: string, shotId: string): Promise<void> {
  const existing = getShotStoryboard(host, shotId);
  if (existing) {
    const flow = sw.createProductionImages(documentId, "storyboard", shotId);
    await Promise.all(existing.images.map(img => flow.delete(img.id).catch(() => undefined)));
  }
  deleteShotStoryboard(host, shotId);
}

/**
 * Generate the whole storyboard for ONE shot: replace any existing frames, then draw each frame the model proposed
 * (a frame that fails to draw is skipped). `frames` come from the `storyboard-from-shot` action; `referenceFrame`
 * (1-based, earlier) reuses that frame's drawn image so a camera-move's frames stay consistent.
 */
export async function applyShotStoryboard(
  sw: Screenwriter,
  host: ScriptEditorHost,
  documentId: string,
  shotId: string,
  shotLabel: string,
  result: StoryboardFromShotResult,
  scene: StoryboardScene,
  instructions?: string,
): Promise<ShotStoryboard> {
  await removeStoryboard(sw, host, documentId, shotId);
  const meta: StoryboardMeta = { caption: shotLabel, instructions };
  setShotStoryboard(host, shotId, { caption: meta.caption, ...(instructions?.trim() ? { instructions: instructions.trim() } : {}), images: [] });
  const drawnIds: (string | null)[] = [];
  for (const frame of result.frames) {
    try {
      const refId = frame.referenceFrame && frame.referenceFrame >= 1 && frame.referenceFrame <= drawnIds.length ? drawnIds[frame.referenceFrame - 1] : null;
      const referenceImage = refId ? (await storyboardFrameDataUrl(sw, documentId, shotId, refId)) ?? undefined : undefined;
      const record = await generateStoryboardFrame(sw, host, documentId, shotId, { meta, description: frame.description, scene, shotLabel, referenceImage });
      drawnIds.push(record.id);
    } catch {
      drawnIds.push(null); // keep indices aligned so a later `referenceFrame` still resolves
    }
  }
  // If nothing drew (e.g. no image provider), don't leave an empty storyboard record behind.
  const final = getShotStoryboard(host, shotId);
  if (final && final.images.length === 0) {
    deleteShotStoryboard(host, shotId);
    return { caption: meta.caption, images: [] };
  }
  return final ?? { caption: meta.caption, images: [] };
}
