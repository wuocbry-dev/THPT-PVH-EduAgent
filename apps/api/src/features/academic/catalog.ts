import { createHash } from 'node:crypto';
import type { Prisma } from '../../generated/prisma/client.js';

// Danh mục loại phòng và tổ hợp môn. Giao diện vẫn gửi TÊN; ở đây tìm hoặc tạo dòng danh mục tương ứng.
type Db = Pick<Prisma.TransactionClient, 'roomKind' | 'subjectCombination'>;

export const STANDARD_ROOM_KIND = 'STANDARD';

// Mã sinh từ tên (trùng cách tính của migration): cùng tên luôn ra cùng mã nên hai người tạo cùng lúc không sinh hai dòng.
export const catalogCode = (prefix: 'RK' | 'TH', name: string) => `${prefix}-${createHash('md5').update(name).digest('hex').slice(0, 12)}`;

// Tên loại phòng → id; rỗng = phòng học thường.
export async function ensureRoomKind(db: Db, name: string | null | undefined): Promise<bigint> {
  const kind = name?.trim();
  if (!kind) {
    return (await db.roomKind.upsert({ where: { code: STANDARD_ROOM_KIND }, update: {}, create: { code: STANDARD_ROOM_KIND, name: 'Phòng học thường' } })).id;
  }
  const existing = await db.roomKind.findFirst({ where: { name: kind }, orderBy: { id: 'asc' } });
  if (existing) return existing.id;
  const code = catalogCode('RK', kind);
  return (await db.roomKind.upsert({ where: { code }, update: {}, create: { code, name: kind } })).id;
}

export const roomKindName = (kind: { code: string; name: string }): string | null => (kind.code === STANDARD_ROOM_KIND ? null : kind.name);

// Tên tổ hợp môn → id; rỗng = chưa có tổ hợp.
export async function ensureCombination(db: Db, name: string | null | undefined): Promise<bigint | null> {
  const combo = name?.trim();
  if (!combo) return null;
  const existing = await db.subjectCombination.findFirst({ where: { name: combo }, orderBy: { id: 'asc' } });
  if (existing) return existing.id;
  const code = catalogCode('TH', combo);
  return (await db.subjectCombination.upsert({ where: { code }, update: {}, create: { code, name: combo } })).id;
}
