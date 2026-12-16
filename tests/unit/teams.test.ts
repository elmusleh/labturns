import { describe, expect, it } from "vitest";
import { parseTeamRoster } from "@/lib/teams";

describe("parseTeamRoster", () => {
  it("parses colon-prefixed teams, CSV rows, and bare email lines", () => {
    const raw = [
      "Team Alpha: alice@uni.de, bob@uni.de",
      "Group B, charlie@uni.de, dave@uni.de",
      "eve@uni.de; frank@uni.de",
    ].join("\n");

    const res = parseTeamRoster(raw, 1);
    expect(res.invalid).toEqual([]);
    expect(res.duplicates).toEqual([]);
    expect(res.teams).toEqual([
      { name: "Team Alpha", emails: ["alice@uni.de", "bob@uni.de"] },
      { name: "Group B", emails: ["charlie@uni.de", "dave@uni.de"] },
      { name: "Team 1", emails: ["eve@uni.de", "frank@uni.de"] },
    ]);
  });

  it("deduplicates emails across teams and rejects + aliases / invalid addresses", () => {
    const raw = [
      "Team 1: alice@uni.de, bob+1@uni.de, not-an-email",
      "Team 2: ALICE@uni.de, carol@uni.de",
    ].join("\n");

    const res = parseTeamRoster(raw, 1);
    expect(res.teams).toEqual([
      { name: "Team 1", emails: ["alice@uni.de"] },
      { name: "Team 2", emails: ["carol@uni.de"] },
    ]);
    expect(res.duplicates).toEqual(["alice@uni.de"]);
    expect(res.invalid).toEqual(["bob+1@uni.de", "not-an-email"]);
  });
});
