"use client";

import type { CategoryDto } from "@pvh/shared";
import { useEffect, useState, type FormEvent } from "react";
import { createCategory, deleteCategory, getCategories, updateCategory } from "../api/categories-api";
import { flattenCategories, indent } from "../lib/tree";
import { CategorySelect } from "./category-select";
import { Button, errorClass, ErrorState, Input, Skeleton, useConfirm } from "@/shared/ui";

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

// F13 – quản lý chuyên mục dạng cây (cha–con, thứ tự hiển thị).
export function CategoryManager() {
  const ask = useConfirm();
  const [categories, setCategories] = useState<CategoryDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // Chuyên mục đang sửa (null = đang thêm mới).
  const [editing, setEditing] = useState<CategoryDto | null>(null);
  const [parentId, setParentId] = useState("");
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let current = true;
    getCategories()
      .then((data) => {
        if (!current) return;
        setCategories(data);
        setLoadError(null);
      })
      .catch((err) => current && setLoadError(errorText(err)));
    return () => {
      current = false;
    };
  }, [version]);

  const reload = () => setVersion((v) => v + 1);

  function startEdit(category: CategoryDto | null) {
    setEditing(category);
    setParentId(category?.parentId ?? "");
    setError(null);
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formEl = e.currentTarget;
    const form = new FormData(formEl);
    const body = {
      name: String(form.get("name")),
      parentId: parentId || null,
      sortOrder: Number(form.get("sortOrder")) || 0,
    };
    setError(null);
    try {
      if (editing) await updateCategory(editing.id, body);
      else await createCategory(body);
      formEl.reset();
      startEdit(null);
      reload();
    } catch (err) {
      setError(errorText(err));
    }
  }

  async function remove(category: CategoryDto) {
    if (!(await ask(`Xóa chuyên mục "${category.name}"? Bài viết thuộc chuyên mục sẽ thành chưa phân loại.`))) return;
    setError(null);
    try {
      await deleteCategory(category.id);
      if (editing?.id === category.id) startEdit(null);
      reload();
    } catch (err) {
      setError(errorText(err));
    }
  }

  const rows = flattenCategories(categories ?? []);

  return (
    <div className="space-y-6">
      <form
        // key để form nạp lại giá trị mặc định khi đổi giữa thêm mới và sửa.
        key={editing?.id ?? "new"}
        onSubmit={onSubmit}
        className="flex max-w-2xl flex-wrap items-end gap-3 rounded-xl border border-border p-4"
      >
        <h2 className="w-full text-lg font-semibold">{editing ? `Sửa: ${editing.name}` : "Thêm chuyên mục"}</h2>
        <label className="space-y-1 text-sm">
          <span>Tên</span>
          <Input name="name" defaultValue={editing?.name} required className="w-56" />
        </label>
        <label className="space-y-1 text-sm">
          <span>Chuyên mục cha</span>
          <CategorySelect key={version} value={parentId} onChange={setParentId} emptyLabel="— Gốc —" />
        </label>
        <label className="space-y-1 text-sm">
          <span>Thứ tự</span>
          <Input
            name="sortOrder"
            type="number"
            min={0}
            defaultValue={editing?.sortOrder ?? 0}
            className="w-24"
 />
        </label>
        <Button type="submit">
          {editing ? "Lưu" : "Thêm"}
        </Button>
        {editing && (
          <Button onClick={() => startEdit(null)} variant="secondary">
            Hủy
          </Button>
        )}
      </form>

      {error && <p className={errorClass}>{error}</p>}
      {loadError && <ErrorState message={loadError} onRetry={reload} />}
      {categories === null && !error && <Skeleton />}

      {categories && (
        <ul className="max-w-2xl divide-y divide-border">
          {rows.map(({ category, depth }) => (
            <li key={category.id} className="flex items-center justify-between gap-4 py-2">
              <span>
                {indent(depth)}
                {category.name}
                <span className="ml-2 text-xs text-muted">/{category.slug} · thứ tự {category.sortOrder}</span>
              </span>
              <span className="flex gap-3 text-sm">
                <Button variant="ghost" onClick={() => startEdit(category)}>
                  Sửa
                </Button>
                <Button variant="ghost" onClick={() => remove(category)}>
                  Xóa
                </Button>
              </span>
            </li>
          ))}
          {rows.length === 0 && <li className="py-2 text-sm text-muted">Chưa có chuyên mục nào.</li>}
        </ul>
      )}
    </div>
  );
}
