import { Injectable } from '@nestjs/common';
import { libraryAudienceLabel, type LibraryCardDto, type LibraryItemDto } from '@pvh/shared';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import { CLASS_NAME_SELECT, className } from '../academic/class-name.js';
import { GRADE_LEVEL, levelOf } from '../academic/grade.js';
import { mediaUrl } from '../media/media-file.js';

export const ITEM_INCLUDE = {
  category: { select: { name: true, slug: true } },
  subject: { select: { name: true } },
  grade: GRADE_LEVEL,
  grades: { select: { grade: GRADE_LEVEL } },
  classes: { select: { classId: true, class: { select: { ...CLASS_NAME_SELECT } } } },
  coverMedia: { select: { storageKey: true } },
  file: true,
  pendingFile: true,
  submitter: { select: { fullName: true } },
  reviewer: { select: { fullName: true } },
  // Bước 44: tên nguồn của tài liệu do trợ lý tìm, số báo cáo có vấn đề.
  scoutSource: { select: { name: true } },
  _count: { select: { reports: true } },
} satisfies Prisma.LibraryItemInclude;

export type ItemRow = Prisma.LibraryItemGetPayload<{ include: typeof ITEM_INCLUDE }>;

const classNames = (row: ItemRow) => row.classes.map((c) => className(c.class)).sort((a, b) => a.localeCompare(b, 'vi'));

// Các khối được xem (đối tượng GRADE), từ thấp tới cao.
export const gradeLevelsOf = (row: { grades: { grade: { level: number } }[] }): number[] => row.grades.map((g) => g.grade.level).sort((a, b) => a - b);

// Đổi bản ghi sang dữ liệu trả ra. Lượt đọc không lưu ở tài liệu mà cộng từ library_views, địa chỉ ảnh bìa suy ra từ media.
@Injectable()
export class LibraryMapper {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  async cards(rows: ItemRow[]): Promise<LibraryCardDto[]> {
    const views = await this.views(rows);
    return rows.map((r) => this.toCard(r, views.get(r.id) ?? 0));
  }

  async card(row: ItemRow): Promise<LibraryCardDto> {
    return (await this.cards([row]))[0];
  }

  async items(rows: ItemRow[]): Promise<LibraryItemDto[]> {
    const views = await this.views(rows);
    return rows.map((r) => this.toItem(r, views.get(r.id) ?? 0));
  }

  async item(row: ItemRow): Promise<LibraryItemDto> {
    return (await this.items([row]))[0];
  }

  private async views(rows: ItemRow[]): Promise<Map<bigint, number>> {
    if (rows.length === 0) return new Map();
    const sums = await this.prisma.libraryViewDaily.groupBy({ by: ['itemId'], where: { itemId: { in: rows.map((r) => r.id) } }, _sum: { count: true } });
    return new Map(sums.map((s) => [s.itemId, s._sum.count ?? 0]));
  }

  // Thẻ tài liệu: không bao giờ có khoá hay URL của kho riêng tư.
  private toCard(row: ItemRow, viewCount: number): LibraryCardDto {
    return {
      id: row.id.toString(),
      slug: row.slug,
      title: row.title,
      author: row.author,
      description: row.description,
      coverUrl: mediaUrl(this.storage, row.coverMedia),
      kind: row.kind,
      categoryName: row.category.name,
      subjectName: row.subject?.name ?? null,
      gradeLevel: levelOf(row),
      audienceLabel: libraryAudienceLabel(row.audience, gradeLevelsOf(row), classNames(row)),
      viewCount,
      publishedAt: row.publishedAt?.toISOString() ?? null,
    };
  }

  private toItem(row: ItemRow, viewCount: number): LibraryItemDto {
    return {
      ...this.toCard(row, viewCount),
      categoryId: row.categoryId.toString(),
      categorySlug: row.category.slug,
      subjectId: row.subjectId?.toString() ?? null,
      publisher: row.publisher,
      publishYear: row.publishYear,
      source: row.source,
      license: row.license,
      allowDownload: row.allowDownload,
      audience: row.audience,
      gradeLevels: gradeLevelsOf(row),
      classIds: row.classes.map((c) => c.classId.toString()),
      classNames: classNames(row),
      status: row.status,
      hasFile: row.file !== null,
      fileMime: row.file?.mimeType ?? null,
      fileSize: row.file ? Number(row.file.size) : null,
      rejectReason: row.rejectReason,
      indexStatus: row.indexStatus,
      indexPages: row.indexPages,
      externalUrl: row.externalUrl,
      origin: row.origin,
      scoutSourceName: row.scoutSource?.name ?? null,
      hiddenReason: row.hiddenReason,
      hiddenAt: row.hiddenAt?.toISOString() ?? null,
      reportCount: row._count.reports,
      submittedById: row.submittedBy.toString(),
      submittedByName: row.submitter.fullName,
      reviewedByName: row.reviewer?.fullName ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
