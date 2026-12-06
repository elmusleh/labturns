import { redirect } from "next/navigation";
import { projectPath } from "@/lib/project";

/** Booking now starts from the date-first schedule on the home page; old links land there. */
export default async function BookPage({ searchParams }: PageProps<"/[project]/book">) {
  const sp = await searchParams;
  const q = new URLSearchParams();
  for (const k of ["ok", "error"] as const) if (typeof sp[k] === "string") q.set(k, sp[k]);
  const base = await projectPath();
  redirect(q.size ? `${base}?${q}` : base);
}
