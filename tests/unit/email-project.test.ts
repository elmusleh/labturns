import { describe, expect, it } from "vitest";
import { bookingCancelledByStaff, bookingConfirmation, bookingMovedByStaff, bookingRoomChanged, staffAdded, withProject } from "@/lib/email/templates";

const turn = { lab: "Group A · Pendulum cart", kit: "Cart 1", day: "Wed 9 Dec", time: "09:45–11:15", room: "C120" };

describe("project name in emails", () => {
  it("prefixes the subject with the code and names the project in both footers", () => {
    const e = withProject(bookingConfirmation("a@stud.th-deg.de", turn, "https://x/r/t"), "MRO-M-1", "MRO-M-1 · Fall 2026/2027");
    expect(e.subject).toBe("[MRO-M-1] Booked: Group A · Pendulum cart, Wed 9 Dec 09:45–11:15");
    expect(e.text).toContain("LabTurns · MRO-M-1 · Fall 2026/2027 — voluntary lab booking");
    expect(e.html).toContain("LabTurns · MRO-M-1 · Fall 2026/2027 — voluntary lab booking");
  });

  it("does not double the prefix and leaves emails alone without a project", () => {
    const base = bookingConfirmation("a@stud.th-deg.de", turn, "https://x/r/t");
    const once = withProject(base, "MRO-M-1", "MRO-M-1");
    expect(withProject(once, "MRO-M-1", "MRO-M-1").subject).toBe(once.subject);
    expect(withProject(base, "", "")).toEqual(base);
  });

  it("escapes the project label in HTML", () => {
    const e = withProject(bookingConfirmation("a@x.de", turn, "https://x"), "A&B", "A&B <Lab>");
    expect(e.html).toContain("A&amp;B &lt;Lab&gt;");
    expect(e.html).not.toContain("<Lab>");
  });

  it("applies per-lab replyTo without overwriting an explicit replyTo", () => {
    const base = bookingConfirmation("a@x.de", turn, "https://x");
    const withCoord = withProject(base, "MRO-M-1", "MRO-M-1", "  coord@th-deg.de  ");
    expect(withCoord.replyTo).toBe("coord@th-deg.de");
    const preserved = withProject(withCoord, "MRO-M-1", "MRO-M-1", "other@th-deg.de");
    expect(preserved.replyTo).toBe("coord@th-deg.de");
    expect(withProject(base, "MRO-M-1", "MRO-M-1", "").replyTo).toBeUndefined();
  });
});

describe("room change and staff invite emails", () => {
  it("formats room change when moved, set, or cleared", () => {
    const moved = bookingRoomChanged("s@stud.th-deg.de", { ...turn, room: "B204" }, "C120", "https://x/r/1");
    expect(moved.subject).toBe("Room updated: Group A · Pendulum cart, Wed 9 Dec 09:45–11:15");
    expect(moved.text).toContain("from C120 to B204");
    expect(moved.html).toContain("https://x/r/1");

    const set = bookingRoomChanged("s@stud.th-deg.de", { ...turn, room: "B204" }, null, "https://x/r/1");
    expect(set.text).toContain("set the room for this session to B204");

    const cleared = bookingRoomChanged("s@stud.th-deg.de", { ...turn, room: null }, "C120", "https://x/r/1");
    expect(cleared.text).toContain("cleared the room listing (was C120)");
  });

  it("formats staffAdded with and without inviter email", () => {
    const e = staffAdded("tutor@th-deg.de", "MRO-M-1 · Fall 2026/2027", "prof@th-deg.de", "https://x/mro/admin");
    expect(e.subject).toBe("You're now staff for MRO-M-1 · Fall 2026/2027");
    expect(e.text).toContain("prof@th-deg.de added you as staff");
    expect(e.html).toContain("https://x/mro/admin");

    const anon = staffAdded("tutor@th-deg.de", "MRO-M-1", null, "https://x/mro/admin");
    expect(anon.text).toContain("You were added as staff for MRO-M-1.");
  });

  it("includes escaped custom staff message on cancellation and move emails", () => {
    const cancelled = bookingCancelledByStaff("s@uni.de", turn, "admin_cancelled", "https://x/mro", "Kit <2> is recalibrating");
    expect(cancelled.text).toContain("Message from lab staff: Kit <2> is recalibrating");
    expect(cancelled.html).toContain("Kit &lt;2&gt; is recalibrating");
    expect(cancelled.html).not.toContain("Kit <2>");

    const moved = bookingMovedByStaff("s@uni.de", turn, "A", "https://x/r/1", "Moved to balance tables");
    expect(moved.text).toContain("Message from lab staff: Moved to balance tables");
    expect(moved.html).toContain("Message from lab staff: Moved to balance tables");
  });
});
