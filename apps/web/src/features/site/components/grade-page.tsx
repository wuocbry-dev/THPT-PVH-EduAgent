import {
  gradeOpeningNote,
  PUBLIC_GRADE_LEVELS,
  PUBLIC_GRADE_PLAN_NOTE,
  PUBLIC_SESSION_LABELS,
  type PublicGradeDto,
  type PublicGradeLevel,
} from "@pvh/shared";
import { ArrowRight, BookOpenText, LogIn, School, Users, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { LatestPosts } from "@/features/posts";
import { Alert, chipStyles, EmptyState, Section, Skeleton, Table } from "@/shared/ui";
import { getGradeLibrary, getPublicGrades } from "../api/grades";
import { CATEGORY_ADMISSION, STUDENT_LOGIN } from "../lib/school-info";
import { PageShell } from "./page-shell";

// Bước 57 – trang /khoi-lop/[khoi]: số liệu, lớp (tên, buổi, tổ hợp), môn + số tiết/tuần, tài liệu của khối; riêng
// khối 10 có tin tuyển sinh. Dữ liệu công khai, cache theo giờ. Không chủ nhiệm, sĩ số từng lớp, thời khoá biểu.

const textLink = "inline-flex items-center gap-1 rounded-lg text-sm font-medium text-primary hover:underline focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none";

export const gradeTitle = (level: PublicGradeLevel) => `Khối ${level}`;

function GradeTabs({ level }: { level: PublicGradeLevel }) {
  return (
    <nav aria-label="Chọn khối" className="flex flex-wrap gap-2">
      {PUBLIC_GRADE_LEVELS.map((l) => (
        <Link key={l} href={`/khoi-lop/${l}`} aria-current={l === level ? "page" : undefined} className={chipStyles(l === level)}>
          {gradeTitle(l)}
        </Link>
      ))}
    </nav>
  );
}

function StatTile({ label, value, Icon }: { label: string; value: number; Icon: LucideIcon }) {
  return (
    <li className="flex items-center gap-3 rounded-2xl border border-border bg-surface p-4 shadow-(--shadow-card)">
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary-soft text-primary">
        <Icon className="size-5" aria-hidden />
      </span>
      <span>
        <span className="block text-2xl font-bold text-navy tabular-nums">{value.toLocaleString("vi-VN")}</span>
        <span className="block text-sm text-muted">{label}</span>
      </span>
    </li>
  );
}

async function GradeLibrary({ level }: { level: PublicGradeLevel }) {
  const list = await getGradeLibrary(level);
  if (!list) return <Alert tone="warning">Không tải được tài liệu lúc này. Hãy tải lại trang sau ít phút.</Alert>;
  if (list.items.length === 0) return <p className="text-sm text-muted">Chưa có tài liệu nào dành riêng cho khối {level}.</p>;
  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {list.items.map((b) => (
        <li key={b.id}>
          <Link
            href={`/thu-vien/tai-lieu/${b.slug}`}
            className="block h-full rounded-2xl border border-border bg-surface p-4 transition-[border-color,box-shadow] duration-150 hover:border-primary-soft-border hover:shadow-(--shadow-card) focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
          >
            <span className="line-clamp-2 font-semibold text-navy">{b.title}</span>
            <span className="text-sm text-muted">{[b.categoryName, b.subjectName].filter(Boolean).join(" · ")}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function SubjectsTable({ grade }: { grade: PublicGradeDto }) {
  if (grade.subjects.length === 0) return <p className="text-sm text-muted">Nhà trường chưa công bố kế hoạch môn học của khối này.</p>;
  return (
    <div className="space-y-2">
      <Table maxHeight="none" label={`Môn học khối ${grade.level}`}>
        <thead>
          <tr>
            <th scope="col">Môn học</th>
            <th scope="col">Loại</th>
            <th scope="col" className="text-right">
              Số tiết/tuần
            </th>
          </tr>
        </thead>
        <tbody>
          {grade.subjects.map((s) => (
            <tr key={s.name}>
              <td className="font-medium">{s.name}</td>
              <td className="text-muted">{s.elective ? "Lựa chọn" : "Bắt buộc"}</td>
              <td className="text-right tabular-nums">{s.periodsPerWeek}</td>
            </tr>
          ))}
        </tbody>
      </Table>
      <p className="text-sm text-muted">{PUBLIC_GRADE_PLAN_NOTE}</p>
    </div>
  );
}

function ClassesTable({ grade }: { grade: PublicGradeDto }) {
  return (
    <Table maxHeight="none" label={`Các lớp khối ${grade.level}`}>
      <thead>
        <tr>
          <th scope="col">Lớp</th>
          <th scope="col">Buổi học</th>
          <th scope="col">Tổ hợp</th>
        </tr>
      </thead>
      <tbody>
        {grade.classes.map((c) => (
          <tr key={c.name}>
            <td className="font-medium">{c.name}</td>
            <td>{PUBLIC_SESSION_LABELS[c.sessions]}</td>
            <td className={c.subjectCombo ? undefined : "text-muted"}>{c.subjectCombo ?? "Chưa xếp tổ hợp"}</td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

function StudentLogin() {
  return (
    <Link
      href={STUDENT_LOGIN.portal}
      className="flex items-center gap-3 rounded-2xl border border-primary-soft-border bg-primary-soft p-4 text-primary transition-colors duration-150 hover:bg-surface focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
    >
      <LogIn className="size-5 shrink-0" aria-hidden />
      <span className="font-medium">Học sinh đăng nhập để xem thời khoá biểu, điểm, thông báo của lớp</span>
      <ArrowRight className="ml-auto size-4 shrink-0" aria-hidden />
    </Link>
  );
}

function LibrarySection({ level, count }: { level: PublicGradeLevel; count: number }) {
  return (
    <Section
      title={`Tài liệu cho khối ${level}`}
      actions={
        count > 0 ? (
          <Link href={`/thu-vien?khoi=${level}`} className={textLink}>
            Xem tất cả ({count})
            <ArrowRight className="size-4" aria-hidden />
          </Link>
        ) : undefined
      }
    >
      <Suspense fallback={<Skeleton lines={3} label="Đang tải tài liệu…" />}>
        <GradeLibrary level={level} />
      </Suspense>
    </Section>
  );
}

function Shell({ level, children }: { level: PublicGradeLevel; children: ReactNode }) {
  return (
    <PageShell title={gradeTitle(level)} description={`Lớp học, môn học và tài liệu của khối ${level} – Trường THPT Phan Văn Hớn.`}>
      <GradeTabs level={level} />
      {children}
    </PageShell>
  );
}

// Nội dung trang một khối (đọc dữ liệu có cache; trang đặt trong <Suspense> vì đọc params).
export async function GradePage({ level }: { level: PublicGradeLevel }) {
  const data = await getPublicGrades();
  if (!data) {
    return (
      <Shell level={level}>
        <Alert tone="warning" title="Không tải được thông tin khối lớp">
          Máy chủ đang bận hoặc mất kết nối. Hãy tải lại trang sau ít phút.
        </Alert>
      </Shell>
    );
  }
  const grade = data.grades.find((g) => g.level === level);
  const levels = data.grades.filter((g) => g.classCount > 0).map((g) => g.level);

  if (!grade || grade.classCount === 0) {
    return (
      <Shell level={level}>
        <EmptyState
          icon={School}
          title={gradeOpeningNote(level, data.schoolYear, levels) ?? "Chưa có lớp trong năm học này"}
          action={
            <Link href="/tuyen-sinh" className={textLink}>
              Xem thông tin tuyển sinh
              <ArrowRight className="size-4" aria-hidden />
            </Link>
          }
        >
          {data.schoolYear ? `Năm học ${data.schoolYear} chưa có lớp khối ${level}.` : undefined}
        </EmptyState>
        {grade && grade.libraryCount > 0 && <LibrarySection level={level} count={grade.libraryCount} />}
      </Shell>
    );
  }

  return (
    <Shell level={level}>
      {data.schoolYear && <p className="-mt-4 text-sm text-muted">Năm học {data.schoolYear}</p>}
      <ul className="grid gap-4 sm:grid-cols-3">
        <StatTile label="Lớp" value={grade.classCount} Icon={School} />
        <StatTile label="Học sinh" value={grade.studentCount} Icon={Users} />
        <StatTile label="Tài liệu" value={grade.libraryCount} Icon={BookOpenText} />
      </ul>

      {/* Mỗi Section trong một ô riêng để cả hai là phần tử đầu (không đường kẻ trên), hai cột thẳng hàng. */}
      <div className="grid gap-8 lg:grid-cols-2">
        <div>
          <Section title="Các lớp">
            <ClassesTable grade={grade} />
          </Section>
        </div>
        <div>
          <Section title="Môn học">
            <SubjectsTable grade={grade} />
          </Section>
        </div>
      </div>

      <LibrarySection level={level} count={grade.libraryCount} />

      {level === 10 && (
        <Section
          title="Tuyển sinh lớp 10"
          actions={
            <Link href="/tuyen-sinh" className={textLink}>
              Xem thông tin tuyển sinh
              <ArrowRight className="size-4" aria-hidden />
            </Link>
          }
        >
          <Suspense fallback={<Skeleton lines={3} label="Đang tải tin tuyển sinh…" />}>
            <LatestPosts category={CATEGORY_ADMISSION} count={3} variant="list" />
          </Suspense>
        </Section>
      )}

      <StudentLogin />
    </Shell>
  );
}

