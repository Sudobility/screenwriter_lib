/**
 * Optional beat-sheet templates. Seeding one creates its beats in order (via `beat.create` with `after`), which the
 * writer can then rename, re-order, delete or add to freely. The beats are plain titles + descriptions; nothing here
 * is tied to the script until the writer assigns scenes to beats.
 */
export interface BeatTemplate {
  id: string;
  name: string;
  description: string;
  beats: { title: string; body: string }[];
}

export const BEAT_TEMPLATES: BeatTemplate[] = [
  {
    id: "eight-sequence",
    name: "Eight-Sequence Structure",
    description: "The feature-film sequence approach: eight act-length movements.",
    beats: [
      { title: "Status Quo / Setup", body: "The hero's world and the dramatic question, up to the inciting incident." },
      { title: "Predicament / Lock-In", body: "The hero is drawn in and committed to the goal; the problem is locked." },
      { title: "First Obstacle", body: "The first attempt and its first real complication; raising stakes." },
      { title: "Midpoint", body: "A turn that reframes the goal — a false win or a point of no return." },
      { title: "Raising Stakes", body: "Pressure mounts, subplots converge, the cost of failure grows." },
      { title: "Main Culmination", body: "The highest tension of Act Two; apparent defeat or all-is-lost." },
      { title: "New Tension", body: "A twist reshapes the final push toward the climax." },
      { title: "Resolution", body: "The climax and the hero's changed world." },
    ],
  },
  {
    id: "save-the-cat",
    name: "Save the Cat (15 beats)",
    description: "Blake Snyder's 15-beat structure.",
    beats: [
      { title: "Opening Image", body: "A snapshot of the hero's world and tone before the story starts." },
      { title: "Theme Stated", body: "Someone states (usually to the hero) what the story is really about." },
      { title: "Set-Up", body: "The hero's ordinary world and what's missing in their life." },
      { title: "Catalyst", body: "The inciting event that knocks the status quo off balance." },
      { title: "Debate", body: "The hero hesitates: should they go on this journey?" },
      { title: "Break into Two", body: "The hero makes a choice and enters the new world of Act Two." },
      { title: "B Story", body: "A new relationship that carries the theme." },
      { title: "Fun and Games", body: "The promise of the premise — the set pieces the audience came for." },
      { title: "Midpoint", body: "A false victory or false defeat; the stakes raise." },
      { title: "Bad Guys Close In", body: "External and internal pressure mounts." },
      { title: "All Is Lost", body: "The lowest point; a whiff of death." },
      { title: "Dark Night of the Soul", body: "The hero wallows in hopelessness before the answer comes." },
      { title: "Break into Three", body: "Thanks to the B story, the hero finds the solution." },
      { title: "Finale", body: "The hero proves the lesson and dismantles the problem." },
      { title: "Final Image", body: "The opposite of the opening image — proof of change." },
    ],
  },
  {
    id: "three-act",
    name: "Three-Act Structure",
    description: "The classic setup / confrontation / resolution spine.",
    beats: [
      { title: "Act One — Setup", body: "Establish the hero, the world and the status quo." },
      { title: "Inciting Incident", body: "The event that starts the story." },
      { title: "First Act Turn", body: "The hero commits to the goal; the story changes direction." },
      { title: "Act Two — Rising Action", body: "Escalating obstacles and complications." },
      { title: "Midpoint", body: "A major shift that raises the stakes." },
      { title: "Second Act Turn", body: "The low point that forces the final push." },
      { title: "Act Three — Climax", body: "The confrontation that resolves the central conflict." },
      { title: "Resolution", body: "The new normal and the hero's changed world." },
    ],
  },
  {
    id: "heros-journey",
    name: "Hero's Journey (12 stages)",
    description: "Campbell / Vogler's monomyth.",
    beats: [
      { title: "Ordinary World", body: "The hero's normal life before the adventure." },
      { title: "Call to Adventure", body: "A challenge or quest is presented." },
      { title: "Refusal of the Call", body: "The hero hesitates or refuses out of fear." },
      { title: "Meeting the Mentor", body: "The hero gains guidance, training or a gift." },
      { title: "Crossing the Threshold", body: "The hero commits and enters the special world." },
      { title: "Tests, Allies, Enemies", body: "The hero learns the rules of the new world." },
      { title: "Approach to the Inmost Cave", body: "Preparation for the central ordeal." },
      { title: "The Ordeal", body: "The hero faces their greatest fear; a death-and-rebirth moment." },
      { title: "Reward", body: "The hero seizes the prize won by surviving the ordeal." },
      { title: "The Road Back", body: "The hero commits to returning, often pursued." },
      { title: "Resurrection", body: "A final, highest-stakes test; the hero is transformed." },
      { title: "Return with the Elixir", body: "The hero returns home changed, with something to share." },
    ],
  },
];

export function beatTemplate(id: string): BeatTemplate | undefined {
  return BEAT_TEMPLATES.find(t => t.id === id);
}
