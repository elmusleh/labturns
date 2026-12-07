import type { AccessMode } from "@/lib/public";

/** The three "Who can book" choices, shared by the Staff & access summary (server) and the Edit dialog (client). */
export const ACCESS_MODES: { value: AccessMode; title: string; subtitle: string }[] = [
  { value: "open", title: "Anyone with the link", subtitle: "Anyone who signs in with an email address can book." },
  { value: "domains", title: "Email domains", subtitle: "Only addresses from your university or organisation, e.g. @stud.university.edu." },
  { value: "invite_only", title: "Invited people only", subtitle: "Only the email addresses on this lab's invite list." },
];
