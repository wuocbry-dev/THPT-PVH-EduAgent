import type { Metadata } from "next";
import { TaskManager } from "@/features/tasks";
import { PageHeader } from "@/shared/ui";

export const metadata: Metadata = { title: "Công việc" };

export default function TasksPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Giao việc và hạn chót" />
      <TaskManager />
    </div>
  );
}
