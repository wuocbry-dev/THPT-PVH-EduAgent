import type { SettingKey } from '@pvh/shared';
import type { Prisma } from '../../generated/prisma/client.js';
import type { PrismaService } from '../../infrastructure/database/prisma.service.js';

// Tên, địa chỉ, điện thoại, email của trường nằm ở bảng school_profile (một dòng, id = 1), không ở system_settings. Trang Cấu
// hình và website vẫn dùng khoá `school.*` như mọi khoá khác; file này là chỗ duy nhất đổi khoá ↔ cột.
export const SCHOOL_COLUMNS = { 'school.name': 'name', 'school.address': 'address', 'school.phone': 'phone', 'school.email': 'email' } as const;
export type SchoolKey = keyof typeof SCHOOL_COLUMNS;
export const isSchoolKey = (key: SettingKey | string): key is SchoolKey => key in SCHOOL_COLUMNS;

// Các ô đã có giá trị, cùng hình dạng với dòng system_settings.
export async function schoolSettings(db: PrismaService | Prisma.TransactionClient) {
  const row = await db.schoolProfile.findUnique({ where: { id: 1 }, include: { updater: { select: { fullName: true } } } });
  if (!row) return [];
  return (Object.entries(SCHOOL_COLUMNS) as [SchoolKey, (typeof SCHOOL_COLUMNS)[SchoolKey]][]).flatMap(([key, column]) => {
    const value = row[column];
    return value === null ? [] : [{ key: key as string, value, updatedAt: row.updatedAt, updater: row.updater }];
  });
}
