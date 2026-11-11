import type { Metadata } from "next";
import { CategoryManager } from "@/features/categories";
import { PageHeader } from "@/shared/ui";

export const metadata: Metadata = { title: "Chuyên mục" };

export default function CategoriesPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Chuyên mục" />
      <CategoryManager />
    </div>
  );
}
