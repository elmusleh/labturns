import { redirect } from "next/navigation";
import { projectPath } from "@/lib/project";

export default async function AdminHome() {
  redirect(await projectPath("/admin/bookings"));
}
