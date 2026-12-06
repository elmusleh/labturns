import { AdminNav } from "@/components/AdminNav";
import { requireAdmin } from "@/lib/auth";
import { projectPath } from "@/lib/project";

export default async function AdminLayout({ children }: LayoutProps<"/[project]/admin">) {
  await requireAdmin();
  const base = await projectPath();
  return (
    <div className="flex flex-col gap-6">
      <AdminNav base={base} />
      {children}
    </div>
  );
}
