import type { SceneView } from "@sudobility/writing_core";
import type { ScriptEditorHost } from "@sudobility/writing_core";
import { beatTemplate } from "./beat-templates";

/**
 * Beat sheet / beat board helpers over the writing_core `beat.*` commands. Beats live in the document's `beats`
 * collection; a scene points at its one beat through `SceneJSON.beatId` (set with `scene.setBeat`). The board view
 * uses each beat's `board` geometry and the `beatLinks` arrows between beats.
 */

export interface BeatView {
  id: string;
  title: string;
  body: string;
  color: string | null;
  board: { x: number; y: number; w: number; h: number; z: number } | null;
  anchorElementId: string | null;
  /** How many scenes are assigned to this beat. */
  sceneCount: number;
}

export interface BeatLinkView {
  id: string;
  from: string;
  to: string;
  label: string;
  style: "arrow" | "line" | "dashed";
  color: string | null;
}

/** The beats, in sheet order (by `pos`). */
export function beatsList(host: ScriptEditorHost): BeatView[] {
  const counts = sceneCountsByBeat(host);
  return [...host.model.beats()]
    .sort((a, b) => (a.pos < b.pos ? -1 : a.pos > b.pos ? 1 : 0))
    .map(b => ({
      id: String(b.id),
      title: b.title.plain,
      body: b.body.plain,
      color: b.color,
      board: b.board,
      anchorElementId: b.anchor ? String(b.anchor.elementId) : null,
      sceneCount: counts.get(String(b.id)) ?? 0,
    }));
}

export function beatLinks(host: ScriptEditorHost): BeatLinkView[] {
  return host.model.beatLinks().map(l => ({ id: String(l.id), from: String(l.from), to: String(l.to), label: l.label, style: l.style, color: l.color }));
}

/** sceneId → beatId for every assigned scene. */
export function sceneBeatMap(host: ScriptEditorHost): Map<string, string> {
  const m = new Map<string, string>();
  for (const s of host.model.scenes()) if (s.beatId) m.set(String(s.id), String(s.beatId));
  return m;
}

function sceneCountsByBeat(host: ScriptEditorHost): Map<string, number> {
  const counts = new Map<string, number>();
  for (const s of host.model.scenes()) if (s.beatId) counts.set(String(s.beatId), (counts.get(String(s.beatId)) ?? 0) + 1);
  return counts;
}

/** The scenes assigned to one beat, in script order. */
export function scenesForBeat(host: ScriptEditorHost, beatId: string): { id: string; heading: string }[] {
  return host.model.scenes().filter(s => String(s.beatId) === beatId).map(s => ({ id: String(s.id), heading: s.headingText }));
}

/** Non-omitted scenes grouped by their beat, plus the scenes assigned to no beat, all in script order. */
export function scenesByBeat(host: ScriptEditorHost): { byBeat: Map<string, SceneView[]>; unassigned: SceneView[] } {
  const byBeat = new Map<string, SceneView[]>();
  const unassigned: SceneView[] = [];
  for (const s of host.model.scenes()) {
    if (s.omitted) continue;
    const beatId = s.beatId ? String(s.beatId) : null;
    if (beatId) {
      const list = byBeat.get(beatId) ?? [];
      list.push(s);
      byBeat.set(beatId, list);
    } else {
      unassigned.push(s);
    }
  }
  return { byBeat, unassigned };
}

/**
 * Physically move a scene (its heading and every member line) within the script, via the core `scene.move`
 * command — the same command writing_ui's Navigator uses for drag-reorder. Dropping before/after an anchor
 * scene. No-op if the anchor is the scene itself.
 */
export function moveSceneInScript(host: ScriptEditorHost, sceneId: string, drop: { before: string } | { after: string }): void {
  const anchor = "before" in drop ? drop.before : drop.after;
  if (anchor === sceneId) return;
  host.execute([{ id: "scene.move", params: { scenes: [sceneId], to: drop } }], { kind: "local-command" });
}

export function createBeat(host: ScriptEditorHost, input: { title?: string; body?: string; after?: string } = {}): void {
  host.execute([{ id: "beat.create", params: input }], { kind: "local-command" });
}

export function updateBeat(
  host: ScriptEditorHost,
  beatId: string,
  patch: { title?: string; body?: string; color?: string | null; board?: { x: number; y: number; w: number; h: number; z: number } | null },
): void {
  host.execute([{ id: "beat.update", params: { beat: beatId, patch } }], { kind: "local-command" });
}

export function deleteBeat(host: ScriptEditorHost, beatId: string): void {
  host.execute([{ id: "beat.delete", params: { beat: beatId } }], { kind: "local-command" });
}

export function reorderBeat(host: ScriptEditorHost, beatId: string, to: { before: string } | { after: string | null }): void {
  host.execute([{ id: "beat.reorder", params: { beat: beatId, to } }], { kind: "local-command" });
}

export function linkBeats(host: ScriptEditorHost, from: string, to: string): void {
  host.execute([{ id: "beat.link", params: { from, to } }], { kind: "local-command" });
}

export function unlinkBeat(host: ScriptEditorHost, link: string): void {
  host.execute([{ id: "beat.unlink", params: { link } }], { kind: "local-command" });
}

export function setSceneBeat(host: ScriptEditorHost, sceneId: string, beatId: string | null): void {
  host.execute([{ id: "scene.setBeat", params: { scene: sceneId, beatId } }], { kind: "local-command" });
}

/**
 * Seed a beat-sheet template's beats in order (appended after any existing beats) AND link them into a linear
 * dependency chain (beat 1 → 2 → … → N) so the board shows the template's default flow; the writer can then
 * draw or remove links for non-linear dependencies. Returns how many beats were created.
 */
export function seedBeatTemplate(host: ScriptEditorHost, templateId: string): number {
  const tpl = beatTemplate(templateId);
  if (!tpl) return 0;
  const before = new Set(beatsList(host).map(b => b.id));
  // Each create appends at the end (pos after the current last), so the template's order is preserved.
  const commands = tpl.beats.map(b => ({ id: "beat.create", params: { title: b.title, body: b.body } }));
  host.execute(commands as never, { kind: "local-command" });
  // The beats just created, already in sheet (pos) = template order.
  const added = beatsList(host).filter(b => !before.has(b.id));
  if (added.length > 1) {
    const links = added.slice(0, -1).map((b, i) => ({ id: "beat.link", params: { from: b.id, to: added[i + 1]!.id } }));
    host.execute(links as never, { kind: "local-command" });
  }
  return tpl.beats.length;
}
