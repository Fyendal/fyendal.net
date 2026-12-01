import { expect, it } from "vitest";
import { ACTIVE_ACHIEVEMENT_IDS } from "@fyendal/protocol";
import { ACHIEVEMENT_GROUPS } from "./catalog.js";

it("lists every active achievement and hides retired Starvo", () => {
  const listed = ACHIEVEMENT_GROUPS.flatMap((group) => group.ids);
  expect(listed).toEqual(ACTIVE_ACHIEVEMENT_IDS);
  expect(listed).not.toContain("beat-starvo");
  expect(listed).toContain("beat-levia");
  expect(listed).toContain("beat-boltyn");
  expect(listed).toContain("beat-ira-sage");
  expect(listed).toContain("beat-aurora");
  expect(listed).toContain("beat-dorinthea");
  expect(listed).toContain("beat-fang");
  expect(listed).toContain("beat-gravy");
});
