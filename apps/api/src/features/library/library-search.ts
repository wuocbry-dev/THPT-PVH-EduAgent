import { normalizeSearch } from '@pvh/shared';
import { Prisma } from '../../generated/prisma/client.js';
import type { PrismaService } from '../../infrastructure/database/prisma.service.js';

// Tìm tài liệu không dấu theo tên, tác giả, nhà xuất bản, mô tả. CSDL không lưu chuỗi đã bỏ dấu: hàm f_unaccent của CSDL bỏ
// dấu ngay trong truy vấn; biểu thức dưới đây phải giống hệt chỉ mục library_items_search_trgm_idx thì chỉ mục mới được dùng.
const SEARCH_TEXT = Prisma.sql`f_unaccent(coalesce(title, '') || ' ' || coalesce(author, '') || ' ' || coalesce(publisher, '') || ' ' || coalesce(description, ''))`;
const MAX_WORDS = 8;

const like = (text: string) => `%${text.replace(/[\\%_]/g, '\\$&')}%`;

type Db = Pick<PrismaService, '$queryRaw'>;

// Mã tài liệu có đủ mọi từ của câu tìm; null = câu tìm trống (không lọc).
export async function matchingItemIds(prisma: Db, query: string | null | undefined): Promise<bigint[] | null> {
  const words = normalizeSearch(query ?? '')
    .split(' ')
    .filter(Boolean)
    .slice(0, MAX_WORDS);
  return words.length > 0 ? idsWithAll(prisma, words) : null;
}

// Mã tài liệu có nguyên cụm từ (kiểm trùng tên).
export function itemIdsWithPhrase(prisma: Db, phrase: string): Promise<bigint[]> {
  return idsWithAll(prisma, [normalizeSearch(phrase)]);
}

async function idsWithAll(prisma: Db, parts: string[]): Promise<bigint[]> {
  const all = Prisma.join(
    parts.map((p) => Prisma.sql`${SEARCH_TEXT} LIKE f_unaccent(${like(p)})`),
    ' AND ',
  );
  return (await prisma.$queryRaw<{ id: bigint }[]>`SELECT id FROM library_items WHERE ${all}`).map((r) => r.id);
}
