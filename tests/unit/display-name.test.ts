import { describe, expect, it } from "vitest";
import { deriveDisplayName, formatEmailListNames } from "@/lib/display-name";

describe("deriveDisplayName", () => {
  it("formats standard firstname.lastname university emails in Title Case", () => {
    expect(deriveDisplayName("max.mustermann@uni.de")).toBe("Max Mustermann");
    expect(deriveDisplayName("MAX.MUSTERMANN@UNI.DE")).toBe("Max Mustermann");
    expect(deriveDisplayName("j_chen@university.edu")).toBe("J. Chen");
  });

  it("preserves multi-part Asian, Indian, and Arabic names without truncating", () => {
    expect(deriveDisplayName("sai.venkata.krishna.reddy@uni.de")).toBe("Sai Venkata Krishna Reddy");
    expect(deriveDisplayName("r.subramanian@uni.de")).toBe("R. Subramanian");
    expect(deriveDisplayName("k.s.prasad@uni.de")).toBe("K. S. Prasad");
    expect(deriveDisplayName("mohammed.al-mansoor@uni.de")).toBe("Mohammed Al-Mansoor");
    expect(deriveDisplayName("wei.li@uni.de")).toBe("Wei Li");
    expect(deriveDisplayName("arjun@uni.de")).toBe("Arjun");
  });

  it("handles hyphenated, apostrophe, accented, and numbered disambiguator emails", () => {
    expect(deriveDisplayName("anna-lena.müller@uni.de")).toBe("Anna-Lena Müller");
    expect(deriveDisplayName("marco.d'angelo@uni.de")).toBe("Marco D'Angelo");
    expect(deriveDisplayName("wei.li2@uni.de")).toBe("Wei Li");
    expect(deriveDisplayName("priya.sharma01@uni.de")).toBe("Priya Sharma");
  });

  it("returns empty string for opaque/numeric matriculation IDs and generic mailboxes", () => {
    expect(deriveDisplayName("s123456@uni.de")).toBe("");
    expect(deriveDisplayName("u048192@uni.de")).toBe("");
    expect(deriveDisplayName("ab12cd@uni.de")).toBe("");
    expect(deriveDisplayName("1234567@uni.de")).toBe("");
    expect(deriveDisplayName("info@uni.de")).toBe("");
    expect(deriveDisplayName("noreply@uni.de")).toBe("");
    expect(deriveDisplayName("a@uni.de")).toBe("");
    expect(deriveDisplayName("")).toBe("");
    expect(deriveDisplayName(null)).toBe("");
  });

  it("formats teammate lists with safe fallback to raw email for ID-only addresses", () => {
    expect(formatEmailListNames(["priya.sharma@uni.de", "s123456@uni.de"])).toBe(
      "Priya Sharma, s123456@uni.de",
    );
  });
});
