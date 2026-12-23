import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';

// Tên lớp không lưu trong CSDL: tên = số khối + phần sau (`classes.section`), vd. 10 + "A1" = "10A1", 10 + " Toán" = "10 Toán".
export interface ClassNameParts {
  section: string;
  grade: { level: number };
}

export const className = (cls: ClassNameParts): string => `${cls.grade.level}${cls.section}`;

export const classNameOf = (cls: ClassNameParts | null | undefined): string | undefined => (cls ? className(cls) : undefined);

// Các cột cần đọc để dựng tên lớp, và thứ tự lớp quen thuộc (khối rồi tới tên).
export const CLASS_NAME_SELECT = { section: true, grade: { select: { level: true } } } satisfies Prisma.SchoolClassSelect;
export const CLASS_ORDER: Prisma.SchoolClassOrderByWithRelationInput[] = [{ grade: { level: 'asc' } }, { section: 'asc' }];

// Tên lớp người dùng gõ → phần lưu vào CSDL. Được có dấu và khoảng trắng, nhưng phải bắt đầu bằng đúng số khối.
export function classSection(name: string, gradeLevel: number): string {
  const text = name.trim().replace(/\s+/g, ' ');
  const section = text.startsWith(String(gradeLevel)) ? text.slice(String(gradeLevel).length) : '';
  if (!section.trim()) {
    throw new BadRequestException(`Tên lớp phải bắt đầu bằng số khối ${gradeLevel}, ví dụ ${gradeLevel}A1 hoặc ${gradeLevel} Toán`);
  }
  return section;
}
