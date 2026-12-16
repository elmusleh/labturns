import { extractEmails } from "@/lib/domain";

export type ParsedTeamImport = {
  name: string;
  emails: string[];
};

export type TeamRosterParseResult = {
  teams: ParsedTeamImport[];
  invalid: string[];
  duplicates: string[];
};

/**
 * Parses a pasted team roster (e.g. copied from Moodle / StudIP / Excel) into named teams.
 * Supported line formats:
 *   - "Team 1: alice@uni.de, bob@uni.de"
 *   - "Group A\talice@uni.de\tbob@uni.de"
 *   - "alice@uni.de, bob@uni.de, charlie@uni.de" (auto-named "Team 1", "Team 2", …)
 * Deduplicates emails globally across all teams so no student ends up in two teams.
 */
export function parseTeamRoster(raw: string, startNumber = 1): TeamRosterParseResult {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const seenGlobal = new Set<string>();
  const teams: ParsedTeamImport[] = [];
  const invalid: string[] = [];
  const duplicates: string[] = [];
  let autoNum = startNumber;

  for (const line of lines) {
    let explicitName = "";
    let emailsPart = line;

    // Check "Team Name: email1, email2" prefix (only before any '@').
    const colon = line.indexOf(":");
    if (colon > 0 && !line.slice(0, colon).includes("@")) {
      explicitName = line.slice(0, colon).trim().slice(0, 60);
      emailsPart = line.slice(colon + 1);
    } else {
      // Check tab/semicolon/comma first column when it's not an email (CSV export: "Team 1,a@uni.de,b@uni.de").
      const firstSep = line.search(/[\t,;]/);
      if (firstSep > 0 && !line.slice(0, firstSep).includes("@")) {
        explicitName = line.slice(0, firstSep).trim().replace(/^["']|["']$/g, "").slice(0, 60);
        emailsPart = line.slice(firstSep + 1);
      }
    }

    const { valid, invalid: lineInvalid } = extractEmails(emailsPart);
    invalid.push(...lineInvalid);

    const uniqueForTeam: string[] = [];
    for (const email of valid) {
      if (seenGlobal.has(email)) {
        duplicates.push(email);
      } else {
        seenGlobal.add(email);
        uniqueForTeam.push(email);
      }
    }

    if (uniqueForTeam.length > 0) {
      teams.push({
        name: explicitName || `Team ${autoNum++}`,
        emails: uniqueForTeam,
      });
    }
  }

  return { teams, invalid, duplicates };
}
