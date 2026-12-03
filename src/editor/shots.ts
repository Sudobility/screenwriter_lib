import type { ScriptEditorHost } from "@sudobility/writing_core";
import type { ScriptElement } from "@sudobility/screenwriter_types";
import { ROLE_TO_TYPE } from "./ai-script";

/**
 * SHOT helpers. A SHOT is a shooting-script camera setup: a `shot`-role element in the script (the uppercase SHOT
 * heading, auto-numbered for display) plus a `ShotJSON` record in the document's `shots` collection that carries its
 * description and camera note and links back to that element (`ShotJSON.elementId` ↔ `ElementJSON.shotId`). Storyboards
 * hang off the shot id (see `storyboards.ts`).
 */

export interface ShotView {
  id: string;
  /** 1-based number within the scene, derived from shot order (not stored). */
  number: number;
  label: string;
  description: string;
  camera: Record<string, unknown>;
  /** The `shot`-role script element that introduces this shot, if linked. */
  elementId: string | null;
}

/** The style id for the `shot` role in this document's template, or null if the template lacks one. */
export function shotStyleId(host: ScriptEditorHost): string | null {
  return host.model.stylesByRole("shot" as never)[0]?.id ?? null;
}

/** The shots of one scene, in document order, numbered 1..N. */
export function shotsForScene(host: ScriptEditorHost, sceneId: string): ShotView[] {
  return host.model.shots(sceneId as never).map((s, i) => ({
    id: String(s.id),
    number: i + 1,
    label: s.label,
    description: s.description.plain,
    camera: s.camera as Record<string, unknown>,
    elementId: s.elementId ? String(s.elementId) : null,
  }));
}

/** Every scene that has at least one shot, with its shots, in script order. */
export function shotsByScene(host: ScriptEditorHost): { sceneId: string; heading: string; shots: ShotView[] }[] {
  return host.model
    .scenes()
    .map(s => ({ sceneId: String(s.id), heading: s.headingText, shots: shotsForScene(host, String(s.id)) }))
    .filter(g => g.shots.length > 0);
}

/** How many shots a scene has — used to gate storyboard generation (a scene needs shots first). */
export function sceneHasShots(host: ScriptEditorHost, sceneId: string): boolean {
  return host.model.shots(sceneId as never).length > 0;
}

/** The camera note stored on a shot, as a display string (shots store `camera` as a free bag; we use `.note`). */
export function cameraNote(camera: Record<string, unknown>): string {
  const n = camera?.note;
  return typeof n === "string" ? n : "";
}

/**
 * The scene's body as `ScriptElement`s aligned 1:1 with their element ids (both filtered to supported, non-empty
 * elements, in order). `afterLine` from the AI is a 1-based index into this `elements` array; 0 = the scene heading.
 */
export interface SceneForShots {
  sceneId: string;
  heading: string;
  elements: ScriptElement[];
  /** `elementIds[i]` is the document element `elements[i]` came from. */
  elementIds: string[];
}

export function readSceneForShots(host: ScriptEditorHost, sceneId: string): SceneForShots | null {
  const scene = host.model.scene(sceneId as never);
  if (!scene) return null;
  const elements: ScriptElement[] = [];
  const elementIds: string[] = [];
  for (const id of scene.elementIds) {
    if (id === scene.id) continue; // heading
    const el = host.model.element(id);
    if (!el) continue;
    const type = el.role ? ROLE_TO_TYPE[el.role] : undefined;
    if (!type || !el.text.plain.trim()) continue;
    elements.push({ type, text: el.text.plain });
    elementIds.push(String(id));
  }
  return { sceneId: String(scene.id), heading: scene.headingText, elements, elementIds };
}

/**
 * Insert one SHOT into a scene: add a `shot`-role element (the uppercase SHOT heading) after `afterElementId`
 * (or at the scene top when null), then create a linked `ShotJSON`. Returns the new shot id, or null if the template
 * has no shot style or the commands failed. Runs as one undoable batch.
 */
export function insertShot(
  host: ScriptEditorHost,
  sceneId: string,
  afterElementId: string | null,
  shot: { label: string; description?: string; camera?: string },
): string | null {
  const style = shotStyleId(host);
  if (!style) return null;
  const after = afterElementId ?? sceneId; // the scene heading element id when inserting at the top
  const insert = host.execute(
    [{ id: "element.insert", params: { after, style, text: shot.label.toUpperCase() } }],
    { kind: "local-command" },
  );
  if (!insert.ok) return null;
  const elementId = insert.effects.inserted[0];
  if (!elementId) return null;
  const camera = shot.camera?.trim() ? { note: shot.camera.trim() } : {};
  const create = host.execute(
    [{ id: "shot.create", params: { sceneId, elementId, label: shot.label, description: shot.description ?? "", camera } }],
    { kind: "local-command" },
  );
  if (!create.ok) return null;
  // The new shot is the only one with this element id.
  const made = host.model.shots(sceneId as never).find(s => String(s.elementId) === elementId);
  return made ? String(made.id) : null;
}

/**
 * Delete a SHOT record. The `shot.delete` command also clears the `shotId` back-ref on its script element; the
 * uppercase SHOT heading line itself stays in the script as an ordinary line the writer can edit or remove (there is
 * no element-delete command — a line is removed by editing text). The caller removes the shot's storyboard separately.
 */
export function deleteShot(host: ScriptEditorHost, shotId: string): void {
  host.execute([{ id: "shot.delete", params: { shot: shotId } }], { kind: "local-command" });
}
