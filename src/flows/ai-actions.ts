import type { ElementId, ScriptEditorHost } from "@sudobility/writing_core";
import type { ScreenwriterClient } from "@sudobility/screenwriter_client";
import type {
  AgentActResult,
  AgentOperation,
  AiActionResponse,
  AiNote,
  AssistantResult,
  AssistantRole,
  CharacterImageResult,
  CharacterInterviewResult,
  GenerateScriptResult,
  LineAlternatesResult,
  LocationLooksResult,
  LocationTimesResult,
  LoglineSynopsisResult,
  NoteFixSuggestion,
  PolishCharacterDialogueResult,
  PolishSceneResult,
  PropImageResult,
  RevisionDiffResult,
  ReviewCategory,
  ScriptBreakdownResult,
  ScriptElement,
  Severity,
  SmartPasteCharactersResult,
  SmartPastePlotsResult,
  SmartPasteScriptResult,
  StoryboardFromShotResult,
  TensionCurveResult,
  VoiceProfile,
  VoiceProfileResult,
} from "@sudobility/screenwriter_types";
import {
  applyFix,
  beatsList,
  cameraNote,
  characterCues,
  characterLines,
  characterNames,
  insertShot,
  mergeSkeleton,
  noteFixContext,
  readScene,
  readSceneForShots,
  sceneInputs,
  scriptPlainText,
  setSceneBeat,
  skeletonForAi,
  type DialogueLine,
  type NoteFixContext,
  type ShotView,
  type Skeleton,
  type StoryboardScene,
} from "../editor";

/** The chat history shared by the assistant and character-interview actions. */
export type AiChatTurn = { role: AssistantRole; text: string };

/**
 * The slice of the AI-action hook (`useAiActions`, in `react/ai-actions.ts`) that the imperative flows below
 * need: run one consent-gated, credit-charged call, resolving to the response or `null` when it did not run or
 * failed. Declaring it here keeps these flows free of any dependency on the React layer; the hook's `AiActions`
 * is a structural superset, so a component passes its `ai` straight in.
 */
export interface AiActionRunner {
  run<R>(call: (client: ScreenwriterClient) => Promise<AiActionResponse<R>>): Promise<AiActionResponse<R> | null>;
}

/**
 * The outcome of one AI action, for the presentation layer to render:
 * - `ok` — the action ran and produced `result`.
 * - `empty` — there was nothing to send (no script, no scenes, blank instruction); the surface shows its own hint.
 * - `failed` — the call ran but did not succeed; the error is already on `ai.error` (shown via `AiNotices`).
 */
export type AiActionOutcome<R> = { status: "ok"; result: R } | { status: "empty" } | { status: "failed" };

const ran = <R>(res: AiActionResponse<R> | null): AiActionOutcome<R> =>
  res ? { status: "ok", result: res.result } : { status: "failed" };

/** Pitch material (logline, genre, synopsis, treatment) from the whole script. `empty` when nothing is written. */
export async function runLoglineSynopsis(
  ai: AiActionRunner,
  host: ScriptEditorHost
): Promise<AiActionOutcome<LoglineSynopsisResult>> {
  const script = scriptPlainText(host.model.elements());
  if (!script) return { status: "empty" };
  return ran(await ai.run(client => client.loglineSynopsis({ script })));
}

/** An AD-style production breakdown, scene by scene. `empty` when the script has no scenes. */
export async function runScriptBreakdown(
  ai: AiActionRunner,
  host: ScriptEditorHost
): Promise<AiActionOutcome<ScriptBreakdownResult>> {
  const inputs = sceneInputs(host, { sceneTextMax: 2_000 });
  if (inputs.length === 0) return { status: "empty" };
  return ran(await ai.run(client => client.scriptBreakdown({ scenes: inputs })));
}

/** Turn an instruction into a plan and a list of typed operations. `empty` on a blank instruction or no scenes. */
export async function runAgentAct(
  ai: AiActionRunner,
  host: ScriptEditorHost,
  instruction: string
): Promise<AiActionOutcome<AgentActResult>> {
  const text = instruction.trim();
  if (!text) return { status: "empty" };
  const scenes = sceneInputs(host);
  if (scenes.length === 0) return { status: "empty" };
  return ran(await ai.run(client => client.agentAct({ instruction: text, scenes, characters: characterNames(host) })));
}

/** What applying one agent operation did, for the surface to report (and where to jump, for a comment). */
export interface ApplyAgentOperationResult {
  message: string;
  jumpToSceneId?: string;
}

/**
 * Apply one AI agent operation as an ordinary undoable command (or, for a rename, one edit per matching cue).
 * The writer drives this per operation; nothing is applied automatically.
 */
export function applyAgentOperation(host: ScriptEditorHost, op: AgentOperation): ApplyAgentOperationResult {
  const local = { kind: "local-command" } as const;
  if (op.kind === "comment") {
    const r = host.execute(
      [
        {
          id: "note.add",
          params: {
            anchor: { kind: "scene", elementId: op.sceneId },
            body: op.body,
            category: op.category,
            source: "ai",
            ...(op.suggestion ? { suggestion: op.suggestion } : {}),
          },
        },
      ],
      local
    );
    return r.ok ? { message: "Comment added.", jumpToSceneId: op.sceneId } : { message: "Could not add the comment." };
  }
  // rename-character: rewrite every matching cue to the new name (upper-cased), each an undoable edit.
  const cues = characterCues(host, op.from);
  const to = op.to.trim().toUpperCase();
  let n = 0;
  for (const cue of cues) {
    const range = { anchor: { elementId: cue.id, offset: 0 }, head: { elementId: cue.id, offset: cue.text.length } };
    if (host.execute([{ id: "text.replaceRange", params: { range, text: to } }], local).ok) n++;
  }
  return { message: n > 0 ? `Renamed ${n} cue${n === 1 ? "" : "s"}.` : "No matching cues to rename." };
}

/** Per-scene dramatic-intensity scores, in scene order. `empty` when the script has no scenes. */
export async function runTensionCurve(
  ai: AiActionRunner,
  host: ScriptEditorHost
): Promise<AiActionOutcome<TensionCurveResult>> {
  const inputs = sceneInputs(host, { sceneTextMax: 1_200 });
  if (inputs.length === 0) return { status: "empty" };
  return ran(await ai.run(client => client.tensionCurve({ scenes: inputs })));
}

/** A read-only answer about the script, grounded in its scenes. `empty` when there is no script to ask about. */
export async function runAssistant(
  ai: AiActionRunner,
  host: ScriptEditorHost,
  question: string,
  history: AiChatTurn[]
): Promise<AiActionOutcome<AssistantResult>> {
  const inputs = sceneInputs(host);
  if (inputs.length === 0) return { status: "empty" };
  return ran(await ai.run(client => client.assistant({ question, scenes: inputs, history })));
}

/** Write a screenplay from a plain-language story (optionally titled). */
export async function runGenerateScript(
  ai: AiActionRunner,
  story: string,
  title?: string
): Promise<AiActionOutcome<GenerateScriptResult>> {
  const trimmed = title?.trim();
  return ran(await ai.run(client => client.generateScript({ story, ...(trimmed ? { title: trimmed } : {}) })));
}

/**
 * Generate a character skeleton from a free-form description and merge it onto `existing` — filling blank fields
 * only, never overwriting what the writer already wrote. The result carries the merged skeleton and which fields
 * were filled.
 */
export async function runGenerateCharacterSkeleton(
  ai: AiActionRunner,
  existing: Skeleton,
  text: string
): Promise<AiActionOutcome<{ skeleton: Skeleton; filled: string[] }>> {
  const res = await ai.run(client => client.generateCharacterSkeleton({ text }));
  if (!res) return { status: "failed" };
  const { skeleton, filled } = mergeSkeleton(existing, skeletonForAi(res.result.skeleton as Skeleton) as Skeleton);
  return { status: "ok", result: { skeleton, filled } };
}

/**
 * Propose and insert shooting-script SHOTs for one scene, each an undoable command. Returns how many were
 * inserted (0 when the scene has nothing to break down or the call did not run).
 */
export async function insertShotsIntoScene(ai: AiActionRunner, host: ScriptEditorHost, sceneId: string): Promise<number> {
  const read = readSceneForShots(host, sceneId);
  if (!read || read.elements.length === 0) return 0;
  const res = await ai.run(client => client.insertShots({ scene: { heading: read.heading || undefined, elements: read.elements } }));
  if (!res) return 0;
  let inserted = 0;
  // Insert in afterLine order; each anchor is a stable existing element id (or null = scene top), so order holds.
  for (const shot of [...res.result.shots].sort((a, b) => a.afterLine - b.afterLine)) {
    const afterElementId = shot.afterLine >= 1 && shot.afterLine <= read.elementIds.length ? read.elementIds[shot.afterLine - 1]! : null;
    const id = insertShot(host, sceneId, afterElementId, { label: shot.label, description: shot.description, camera: shot.camera });
    if (id) inserted++;
  }
  return inserted;
}

/**
 * Ask the AI which beat one scene best serves and write it with `scene.setBeat`. Returns whether the scene was
 * read and sent (false when it has no lines or the call did not run); needs beats to exist.
 */
export async function assignBeatToScene(ai: AiActionRunner, host: ScriptEditorHost, sceneId: string): Promise<boolean> {
  const read = readScene(host, sceneId);
  if (!read || read.elements.length === 0) return false;
  const beats = beatsList(host);
  const beatPayload = beats.map(b => ({ title: b.title || "(untitled beat)", body: b.body || undefined }));
  const res = await ai.run(client => client.assignSceneBeat({ scene: { heading: read.heading || undefined, elements: read.elements }, beats: beatPayload }));
  if (!res) return false; // consent/credits handled by the surface's notices
  const n = res.result.beatNumber;
  if (n >= 1 && n <= beats.length) setSceneBeat(host, sceneId, beats[n - 1]!.id);
  return true;
}

/** The outcome of a tonal pass: `no-scene` when there is no scene with lines to retone. */
export type TonePassOutcome =
  | { status: "ok"; ctx: NoteFixContext; result: NoteFixSuggestion }
  | { status: "no-scene" }
  | { status: "failed" };

/**
 * Rewrite one scene toward a tone, keeping what happens. Reuses the note-fix machinery for the per-element
 * diff/staleness guard, so a synthetic note is passed (its title/body/category are unused on this path).
 */
export async function runTonePass(
  ai: AiActionRunner,
  host: ScriptEditorHost,
  sceneId: string | undefined,
  tone: string
): Promise<TonePassOutcome> {
  const ctx = noteFixContext(host, { title: "Tone", body: "Tone pass", category: "pacing", anchors: [] }, sceneId);
  if (!ctx) return { status: "no-scene" };
  const res = await ai.run(client => client.tonePass({ scene: ctx.request.scene, tone }));
  return res ? { status: "ok", ctx, result: res.result } : { status: "failed" };
}

/** A character's voice profile from their own lines. `empty` when the character has no dialogue in the script. */
export async function runVoiceProfile(
  ai: AiActionRunner,
  host: ScriptEditorHost,
  name: string,
  aliases: string[]
): Promise<AiActionOutcome<VoiceProfileResult>> {
  const lines = characterLines(host, [name, ...aliases]);
  if (lines.length === 0) return { status: "empty" };
  return ran(await ai.run(client => client.voiceProfile({ name, lines })));
}

/** Up to ~2,000 chars of a character's voice profile as a prompt string, or undefined when there is nothing useful. */
const profileText = (p: VoiceProfile | null): string | undefined => {
  if (!p) return undefined;
  const s = [p.summary, p.vocabulary, p.rhythm, p.tics].map(x => x?.trim()).filter(Boolean).join("\n");
  return s ? s.slice(0, 2_000) : undefined;
};

/** Interview a character in their own voice, grounded in their lines (and voice profile, if any). */
export async function runCharacterInterview(
  ai: AiActionRunner,
  host: ScriptEditorHost,
  name: string,
  aliases: string[],
  question: string,
  profile: VoiceProfile | null,
  history: AiChatTurn[]
): Promise<AiActionOutcome<CharacterInterviewResult>> {
  const lines = characterLines(host, [name, ...aliases]);
  const prof = profileText(profile);
  return ran(await ai.run(client => client.characterInterview({ name, question, lines, ...(prof ? { profile: prof } : {}), history })));
}

/** One proposed dialogue rewrite: the line it replaces and the new text. */
export interface DialoguePolishProposal {
  line: DialogueLine;
  after: string;
}

/**
 * Polish a character's dialogue to fit their skeleton. Returns only the lines that actually changed (an empty list
 * means the AI found nothing worth changing). The surface applies the chosen ones with `applyLineEdits`.
 */
export async function runPolishDialogue(
  ai: AiActionRunner,
  character: string,
  skeleton: ReturnType<typeof skeletonForAi>,
  usable: DialogueLine[],
  intensity: "light" | "medium" | "bold"
): Promise<AiActionOutcome<DialoguePolishProposal[]>> {
  const res = await ai.run(client =>
    client.polishCharacterDialogue({ character, skeleton, dialogues: usable.map(l => ({ id: l.id, text: l.text })), intensity })
  );
  if (!res) return { status: "failed" };
  const byId = new Map(usable.map(l => [l.id, l]));
  const next = res.result.dialogues.flatMap(d => {
    const line = byId.get(d.id);
    return line && d.text.trim() !== line.text.trim() ? [{ line, after: d.text }] : [];
  });
  return { status: "ok", result: next };
}

/**
 * Polish a whole scene to fit each speaking character's skeleton. Returns the rewritten elements; the surface
 * compares them against `read.elements` and replaces the scene with `replaceSceneBody` if the writer accepts.
 */
export async function runPolishScene(
  ai: AiActionRunner,
  read: NonNullable<ReturnType<typeof readScene>>,
  characters: { name: string; skeleton: ReturnType<typeof skeletonForAi> }[],
  intensity: "light" | "medium" | "bold"
): Promise<AiActionOutcome<PolishSceneResult["elements"]>> {
  const res = await ai.run(client =>
    client.polishScene({ scene: { heading: read.heading, elements: read.elements }, characters, intensity })
  );
  return res ? { status: "ok", result: res.result.elements } : { status: "failed" };
}

/** The outcome of requesting line alternates: `no-line` when the caret is not on an editable line. */
export type LineAlternatesOutcome =
  | { status: "ok"; ctx: NoteFixContext; stored: string; options: LineAlternatesResult["alternates"] }
  | { status: "no-line" }
  | { status: "failed" };

/**
 * Several AI rewrites of one line. Reuses the note-fix scene snapshot + `seen` staleness map (a synthetic note is
 * passed, its title/body/category unused on this path). `stored` is the line's text when the AI saw it.
 */
export async function runLineAlternates(ai: AiActionRunner, host: ScriptEditorHost, targetId: string): Promise<LineAlternatesOutcome> {
  const scene = host.model.sceneOf(targetId as ElementId);
  const ctx = noteFixContext(host, { title: "Alternates", body: "Line alternates", category: "pacing", anchors: [] }, scene ? String(scene.id) : undefined);
  if (!ctx || !ctx.seen.has(targetId)) return { status: "no-line" };
  const res = await ai.run(client => client.lineAlternates({ scene: ctx.request.scene, targetId, count: 3 }));
  return res ? { status: "ok", ctx, stored: ctx.seen.get(targetId)!.stored, options: res.result.alternates } : { status: "failed" };
}

/** Replacing a line with a chosen alternate: `stale` when it changed since the AI saw it. */
export type ApplyLineAlternateResult = { status: "ok"; sceneId: string } | { status: "stale" } | { status: "failed" };

/** Replace one line with the chosen alternate, refusing if the line changed since `stored`. */
export function applyLineAlternate(
  host: ScriptEditorHost,
  ctx: NoteFixContext,
  targetId: string,
  stored: string,
  text: string
): ApplyLineAlternateResult {
  if (host.model.element(targetId as ElementId)?.text.plain !== stored) return { status: "stale" };
  const range = { anchor: { elementId: targetId, offset: 0 }, head: { elementId: targetId, offset: stored.length } };
  const ok = host.execute([{ id: "text.replaceRange", params: { range, text } }], { kind: "local-command" }).ok;
  return ok ? { status: "ok", sceneId: ctx.sceneId } : { status: "failed" };
}

/** Ask the AI for up to three ways to fix what a review note describes. The surface applies one with `applyFix`. */
export async function runSuggestNoteFix(
  ai: AiActionRunner,
  request: NoteFixContext["request"]
): Promise<AiActionOutcome<NoteFixSuggestion[]>> {
  const res = await ai.run(client => client.suggestNoteFix(request));
  if (!res) return { status: "failed" };
  return { status: "ok", result: res.result.suggestions };
}

type ModelNote = ReturnType<ScriptEditorHost["model"]["notes"]>[number];

/** A stored comment, shaped as an `AiNote` so the shared note-fix machinery can act on it. */
function noteAsAiNote(n: ModelNote, sceneId: string | null): AiNote {
  const elementId = n.anchor.kind === "element" ? String(n.anchor.elementId) : undefined;
  return {
    id: n.id,
    title: n.title || n.category,
    body: n.body.plain,
    category: n.category as ReviewCategory,
    severity: (n.severity ?? "moderate") as Severity,
    suggestion: n.suggestion?.plain ?? null,
    anchors: sceneId ? [{ sceneId, ...(elementId ? { elementId } : {}), contentHash: "" }] : [],
  };
}

/**
 * Fix every TODO comment with AI in one pass: for each, ask for fixes, apply the top one, and mark it completed.
 * Each edit is an ordinary undoable command and the comment stays in history. `interrupted` is true when a call
 * did not run (consent/credits/paywall) — the surface then shows no summary, as before.
 */
export async function fixAllTodosWithAi(
  ai: AiActionRunner,
  host: ScriptEditorHost
): Promise<{ fixed: number; skipped: number; interrupted: boolean }> {
  const todos = host.model.notes({ status: "todo" });
  let fixed = 0;
  let skipped = 0;
  for (const n of todos) {
    const anchor = n.anchor;
    let sceneId: string | null = null;
    if (anchor.kind === "scene") {
      const headingId = anchor.elementId; // capture before the closure (TS drops the narrowing inside it)
      const s = host.model.scenes().find(sc => String(sc.id) === String(headingId));
      sceneId = s ? String(s.id) : null;
    } else if (anchor.kind === "element") {
      const s = host.model.sceneOf(anchor.elementId as ElementId);
      sceneId = s ? String(s.id) : null;
    }
    const ctx = noteFixContext(host, noteAsAiNote(n, sceneId), sceneId ?? undefined);
    if (!ctx) {
      skipped++;
      continue;
    }
    const res = await ai.run(client => client.suggestNoteFix(ctx.request));
    if (!res) return { fixed, skipped, interrupted: true }; // consent/credits/paywall interrupted; the writer retries
    const best = res.result.suggestions[0];
    if (!best) {
      skipped++;
      continue;
    }
    if (applyFix(host, ctx, best).applied > 0) {
      host.execute([{ id: "note.setStatus", params: { noteId: n.id, status: "completed" } }], { kind: "local-command" });
      fixed++;
    } else skipped++;
  }
  return { fixed, skipped, interrupted: false };
}

/** The outcome of a revision diff: `no-content` when a version could not be read. */
export type RevisionDiffOutcome = AiActionOutcome<RevisionDiffResult> | { status: "no-content" };

/**
 * Compare a snapshot against the current script at the story level. Reads the snapshot's content through the
 * injected client (a `Pick` of `ScreenwriterClient`) so the surface makes no direct API call of its own.
 */
export async function runRevisionDiff(
  ai: AiActionRunner,
  client: Pick<ScreenwriterClient, "getSnapshotContent">,
  host: ScriptEditorHost,
  snapshot: { id: string; name?: string | null }
): Promise<RevisionDiffOutcome> {
  const before = scriptPlainText(await client.getSnapshotContent(snapshot.id).then(d => d.elements).catch(() => []));
  const after = scriptPlainText(host.model.elements());
  if (!before || !after) return { status: "no-content" };
  return ran(
    await ai.run(c => c.revisionDiff({ before, after, beforeLabel: snapshot.name || "Snapshot", afterLabel: "Current" }))
  );
}

/** Smart Paste: read characters from pasted text. `knownNames` (existing characters) are read from the document. */
export async function runSmartPasteCharacters(
  ai: AiActionRunner,
  host: ScriptEditorHost,
  text: string,
  knownNamesMax: number
): Promise<AiActionOutcome<SmartPasteCharactersResult>> {
  const knownNames = host.model
    .entities({ kind: "character" })
    .map(e => e.name)
    .slice(0, knownNamesMax);
  return ran(await ai.run(client => client.smartPasteCharacters({ text, ...(knownNames.length ? { knownNames } : {}) })));
}

/** Smart Paste: read the main plot and subplots from pasted text. */
export async function runSmartPastePlots(ai: AiActionRunner, text: string): Promise<AiActionOutcome<SmartPastePlotsResult>> {
  return ran(await ai.run(client => client.smartPastePlots({ text })));
}

/** Smart Paste: format pasted text as a script, keeping the writer's words. */
export async function runSmartPasteScript(ai: AiActionRunner, text: string): Promise<AiActionOutcome<SmartPasteScriptResult>> {
  return ran(await ai.run(client => client.smartPasteScript({ text })));
}

// ─── Image & storyboard generation ─────────────────────────────────────────────
// The image endpoints return their result directly (not an AiActionResponse), so `asAction` wraps it for
// `ai.run`'s type. Only the generated image's id/metadata flows through here; its BYTES are fetched and
// rendered by the presentation layer (web: Blob/canvas/objectURL; RN: its own Image source) through the
// screenwriter facade, so no pixel work crosses into the lib. `storyboardFromShot` is already an AI action.
const asAction = <T>(result: T): AiActionResponse<T> => ({ result, usage: { credits: 0, promptTokens: 0, completionTokens: 0 } });

/** Reference image passed to a sheet/times generation: the chosen look's tile, a data URL the UI produced. */
export interface SheetFromLookInput {
  description: string;
  selectedLook: number;
  referenceImage: string;
}

/** Generate 16 character looks from a composed description. */
export async function runGenerateCharacterLooks(ai: AiActionRunner, documentId: string, characterId: string, description: string): Promise<AiActionOutcome<CharacterImageResult>> {
  return ran(await ai.run(client => client.generateCharacterLooks(documentId, characterId, { description }).then(asAction<CharacterImageResult>)));
}

/** Generate the eight-view character sheet around a chosen look. */
export async function runGenerateCharacterSheet(ai: AiActionRunner, documentId: string, characterId: string, input: SheetFromLookInput): Promise<AiActionOutcome<CharacterImageResult>> {
  return ran(await ai.run(client => client.generateCharacterSheet(documentId, characterId, input).then(asAction<CharacterImageResult>)));
}

/** Generate 16 location designs from a description. */
export async function runGenerateLocationLooks(ai: AiActionRunner, documentId: string, locationId: string, description: string): Promise<AiActionOutcome<LocationLooksResult>> {
  return ran(await ai.run(client => client.generateLocationLooks(documentId, locationId, { description }).then(asAction<LocationLooksResult>)));
}

/** Generate the times-of-day images around a chosen location look. */
export async function runGenerateLocationTimes(ai: AiActionRunner, documentId: string, locationId: string, input: SheetFromLookInput): Promise<AiActionOutcome<LocationTimesResult>> {
  return ran(await ai.run(client => client.generateLocationTimes(documentId, locationId, input).then(asAction<LocationTimesResult>)));
}

/** Generate 16 prop looks from a description. */
export async function runGeneratePropLooks(ai: AiActionRunner, documentId: string, propId: string, description: string): Promise<AiActionOutcome<PropImageResult>> {
  return ran(await ai.run(client => client.generatePropLooks(documentId, propId, { description }).then(asAction<PropImageResult>)));
}

/** Generate the prop sheet around a chosen prop look. */
export async function runGeneratePropSheet(ai: AiActionRunner, documentId: string, propId: string, input: SheetFromLookInput): Promise<AiActionOutcome<PropImageResult>> {
  return ran(await ai.run(client => client.generatePropSheet(documentId, propId, input).then(asAction<PropImageResult>)));
}

/** Draw the line-art storyboard frames for one shot in its scene (optionally guided by free-text instructions). */
export async function runStoryboardFromShot(ai: AiActionRunner, shot: ShotView, scene: StoryboardScene, instructions?: string): Promise<AiActionOutcome<StoryboardFromShotResult>> {
  const trimmed = instructions?.trim() || undefined;
  return ran(
    await ai.run(client =>
      client.storyboardFromShot({
        shot: { label: shot.label || undefined, description: shot.description || shot.label || "the shot", camera: cameraNote(shot.camera) || undefined },
        scene: { heading: scene.heading, elements: scene.elements },
        ...(trimmed ? { instructions: trimmed } : {}),
      })
    )
  );
}
