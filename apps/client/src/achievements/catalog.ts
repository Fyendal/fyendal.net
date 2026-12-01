import type { AchievementId } from "@fyendal/protocol";

export const ACHIEVEMENT_GROUPS: ReadonlyArray<{
  titleId: string;
  ids: readonly AchievementId[];
}> = [
  { titleId: "achievements.group.first", ids: ["first-victory", "first-pvp-win", "first-bot-win"] },
  { titleId: "achievements.group.challenges", ids: [
    "big-turn", "relentless-victory", "full-hand", "overkill", "healthy-victory", "last-life",
    "five-strike-turn", "iron-wall", "second-wind", "long-game", "against-the-odds", "empty-tank",
  ] },
  { titleId: "achievements.group.bots", ids: [
    "beat-bravo", "beat-briar", "beat-kayo", "beat-cindra",
    "beat-ira", "beat-hala", "beat-jarl", "beat-levia", "beat-boltyn", "beat-ira-sage",
    "beat-aurora", "beat-dorinthea", "beat-fang", "beat-gravy",
  ] },
];

/** Hidden from players outside the beta allowlist unless already earned. */
export const BETA_ACHIEVEMENT_IDS: ReadonlySet<AchievementId> = new Set<AchievementId>(["beat-gravy"]);

export const ACHIEVEMENT_BOT_HEROES: Partial<Record<AchievementId, string>> = {
  "beat-bravo": "Bravo, Flattering Showman",
  "beat-briar": "Briar",
  "beat-kayo": "Kayo",
  "beat-cindra": "Cindra, Dracai of Retribution",
  "beat-ira": "Ira, Scarlet Revenger",
  "beat-hala": "Hala, Bladesaint of the Vow",
  "beat-jarl": "Jarl Vetreiði",
  "beat-levia": "Levia, Shadowborn Abomination",
  "beat-boltyn": "Ser Boltyn, Breaker of Dawn",
  "beat-ira-sage": "Ira, Crimson Haze",
  "beat-aurora": "Aurora, Legacy of Tempest",
  "beat-dorinthea": "Dorinthea",
  "beat-fang": "Fang, Dracai of Blades",
  "beat-gravy": "Gravy Bones, Shipwrecked Looter",
};

export function achievementMessageId(id: AchievementId, part: "name" | "description"): string {
  return `achievements.${id.replaceAll("-", "")}.${part}`;
}
