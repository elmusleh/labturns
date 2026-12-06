// Adds a platform admin (can create projects and run every project) and makes them
// staff of the default project. Usage: npm run admin:add -- someone@stud.th-deg.de
// Reads NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY from the environment
// (npm script loads .env.local; for production pass the production values).
import { createClient } from "@supabase/supabase-js";

const email = (process.argv[2] ?? "").trim().toLowerCase();
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error("Usage: npm run admin:add -- <email>");
  process.exit(1);
}
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SECRET_KEY;
if (!url || !key) {
  console.error("Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY.");
  process.exit(1);
}
const supabase = createClient(url, key, { auth: { persistSession: false } });
const { error } = await supabase.from("platform_admins").upsert({ email, added_by: "cli" }, { onConflict: "email" });
if (error) {
  console.error("Failed:", error.message);
  process.exit(1);
}
const { data: project } = await supabase.from("projects").select("id").eq("is_default", true).maybeSingle();
if (project) {
  const { error: staffError } = await supabase
    .from("project_staff")
    .upsert({ project_id: project.id, email, added_by: "cli" }, { onConflict: "project_id,email" });
  if (staffError) console.error("Platform admin added, but not as project staff:", staffError.message);
}
console.log(`Admin added: ${email}`);
