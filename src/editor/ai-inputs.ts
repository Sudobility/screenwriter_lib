import type { ScriptEditorHost } from "@sudobility/writing_core";

/** One scene reduced to the fields the AI scene-level passes take. */
export interface SceneInput {
  id: string;
  heading: string;
  text: string;
}

export interface SceneInputsOptions {
  /** Max chars of body text per scene (the scene's element text, its heading excluded). Default 1500. */
  sceneTextMax?: number;
  /** Max number of scenes returned. Default 160. */
  maxScenes?: number;
}

/**
 * Each scene as `{ id, heading, text }` for an AI scene-level pass: `text` is the scene's element text
 * (its heading excluded), joined with spaces and capped; scenes with neither heading nor body are dropped,
 * and the list is capped to `maxScenes`. Extracted from the duplicated `sceneInputs` in the AI `*Section`
 * components (tension curve, script breakdown, assistant, agent-act), which differed only in the per-scene cap.
 */
export function sceneInputs(host: ScriptEditorHost, options: SceneInputsOptions = {}): SceneInput[] {
  const sceneTextMax = options.sceneTextMax ?? 1500;
  const maxScenes = options.maxScenes ?? 160;
  return host.model
    .scenes()
    .map(s => {
      const parts: string[] = [];
      for (const id of s.elementIds) {
        if (id === s.id) continue;
        const t = host.model.element(id)?.text.plain.trim();
        if (t) parts.push(t);
      }
      return { id: String(s.id), heading: s.headingText || "", text: parts.join(" ").slice(0, sceneTextMax) };
    })
    .filter(s => s.heading || s.text)
    .slice(0, maxScenes);
}

/**
 * The whole script as plain text: each element's trimmed text, in order, newline-joined, then capped.
 * Works on the live model's elements or a `DocumentJSON`'s elements (anything with `text.plain`).
 * Unifies `serializeScript` (logline/synopsis, over `host.model.elements()`) and `textOf` (revision summary,
 * over a snapshot's elements). Default cap 120 000 chars.
 */
export function scriptPlainText(
  elements: readonly { text: { plain: string } }[],
  max = 120_000,
): string {
  const lines: string[] = [];
  for (const e of elements) {
    const t = e.text.plain.trim();
    if (t) lines.push(t);
  }
  return lines.join("\n").slice(0, max);
}
