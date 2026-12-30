#!/usr/bin/env node
/**
 * Operator CLI for merging two standalone LabTurns labs into one multi-course physical lab workspace.
 * Uses the exact same transactional Postgres RPCs (`preview_merge_projects` + `merge_projects_into_courses`)
 * as the in-app Merge Lab Wizard in Admin → Advanced.
 *
 * Defaults to --dry-run (read-only preview + overlap check). Pass --execute to apply.
 *
 * Usage:
 *   node --env-file=.env.local scripts/merge-labs.mjs \
 *     --target mro-m-1-f26 \
 *     --source extra-sensor-lab \
 *     --workspace-slug robotics-lab-cham \
 *     --map "Tumbller robot=Tumbller robot" \
 *     [--execute]
 */

import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_ROLE = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!SUPABASE_URL || !SERVICE_ROLE) {
  console.error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY). Run with --env-file=.env.local.");
  process.exit(1);
}

function parseArgs(argv) {
  const opts = { target: "", source: "", workspaceSlug: "", maps: [], execute: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--target") opts.target = (argv[++i] ?? "").trim().toLowerCase();
    else if (a === "--source") opts.source = (argv[++i] ?? "").trim().toLowerCase();
    else if (a === "--workspace-slug") opts.workspaceSlug = (argv[++i] ?? "").trim().toLowerCase();
    else if (a === "--map") opts.maps.push(argv[++i] ?? "");
    else if (a === "--execute") opts.execute = true;
    else if (a === "--help" || a === "-h") {
      console.log(
        "Usage: node --env-file=.env.local scripts/merge-labs.mjs --target <slug> --source <slug> [--workspace-slug <slug>] [--map <srcGroup>=<tgtGroup>] [--execute]",
      );
      process.exit(0);
    }
  }
  return opts;
}

const opts = parseArgs(process.argv.slice(2));
if (!opts.target || !opts.source) {
  console.error("Error: --target <slug> and --source <slug> are required.");
  process.exit(1);
}

const admin = createClient(SUPABASE_URL, SERVICE_ROLE, { auth: { persistSession: false } });

async function findProject(slug) {
  const { data: direct } = await admin.from("projects").select("id, project_slug, course_name").eq("project_slug", slug).maybeSingle();
  if (direct) return direct;
  const { data: course } = await admin.from("courses").select("project_id").eq("slug", slug).maybeSingle();
  if (course) {
    const { data: parent } = await admin
      .from("projects")
      .select("id, project_slug, course_name")
      .eq("id", course.project_id)
      .maybeSingle();
    return parent;
  }
  return null;
}

async function main() {
  const [target, source] = await Promise.all([findProject(opts.target), findProject(opts.source)]);
  if (!target) throw new Error(`Target lab not found: ${opts.target}`);
  if (!source) throw new Error(`Source lab not found: ${opts.source}`);

  const [{ data: targetGroups }, { data: sourceGroups }] = await Promise.all([
    admin.from("lab_groups").select("id, name").eq("project_id", target.id).order("sort"),
    admin.from("lab_groups").select("id, name").eq("project_id", source.id).order("sort"),
  ]);

  const groupMap = {};
  for (const pair of opts.maps) {
    const eq = pair.indexOf("=");
    if (eq <= 0) throw new Error(`Invalid --map "${pair}". Expected "Source Name=Target Name" or UUIDs.`);
    const left = pair.slice(0, eq).trim();
    const right = pair.slice(eq + 1).trim();
    const sg = (sourceGroups ?? []).find((g) => g.id === left || g.name.toLowerCase() === left.toLowerCase());
    const tg = (targetGroups ?? []).find((g) => g.id === right || g.name.toLowerCase() === right.toLowerCase());
    if (!sg) throw new Error(`Source hardware group not found: "${left}"`);
    if (!tg) throw new Error(`Target hardware group not found: "${right}"`);
    groupMap[sg.id] = tg.id;
  }

  // Default auto-match exact group names when no --map was specified.
  if (opts.maps.length === 0) {
    for (const sg of sourceGroups ?? []) {
      const match = (targetGroups ?? []).find((tg) => tg.name.toLowerCase() === sg.name.toLowerCase());
      if (match) groupMap[sg.id] = match.id;
    }
  }

  console.log(`\nTarget lab: ${target.course_name} (/${target.project_slug})`);
  console.log(`Source lab: ${source.course_name} (/${source.project_slug})`);
  console.log("Hardware mapping:");
  for (const sg of sourceGroups ?? []) {
    const tid = groupMap[sg.id];
    const tg = tid ? (targetGroups ?? []).find((g) => g.id === tid) : null;
    console.log(`  • ${sg.name} -> ${tg ? `SHARE with ${tg.name}` : "KEEP separate (course-only)"}`);
  }

  const { data: preview, error: prevErr } = await admin.rpc("preview_merge_projects", {
    p_target_project_id: target.id,
    p_source_project_id: source.id,
    p_group_map: groupMap,
  });
  if (prevErr) throw new Error(`Preview failed: ${prevErr.message}`);

  console.log("\nDry-run preview:");
  console.log(`  • Target needs conversion: ${preview.target_needs_conversion ? "yes" : "no (already multi-course)"}`);
  console.log(`  • Sessions to move:        ${preview.sessions_count}`);
  console.log(`  • Active bookings kept:    ${preview.active_upcoming_bookings} (0 cancelled)`);
  console.log(`  • Invited emails moved:    ${preview.invites_count}`);
  console.log(`  • Teams moved:             ${preview.teams_count}`);

  const warnings = preview.overlap_warnings ?? [];
  if (warnings.length > 0) {
    console.log(`\n⚠️  Overlap warnings (${warnings.length}):`);
    for (const w of warnings) {
      console.log(`  - ${w.hardware} @ ${w.starts_at}..${w.ends_at}: ${w.combined_units} booked across ${w.available_units} physical units`);
    }
  } else {
    console.log("  • Overlap conflicts:       0");
  }

  if (!opts.execute) {
    console.log("\nDry run complete (no database changes made). Re-run with --execute to perform the atomic merge.");
    return;
  }

  const { data: result, error: execErr } = await admin.rpc("merge_projects_into_courses", {
    p_target_project_id: target.id,
    p_source_project_id: source.id,
    ...(opts.workspaceSlug ? { p_workspace_slug: opts.workspaceSlug } : {}),
    p_group_map: groupMap,
  });
  if (execErr) throw new Error(`Merge failed (rolled back cleanly): ${execErr.message}`);

  console.log("\n✅ Merge completed atomically!");
  console.log(JSON.stringify(result, null, 2));
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
