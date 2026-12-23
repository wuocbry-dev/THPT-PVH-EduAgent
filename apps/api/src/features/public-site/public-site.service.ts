import { HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import {
  MEDIA_DOCUMENT_EXTENSIONS,
  MEDIA_DOCUMENT_MIME_TYPES,
  PUBLIC_HOME_KEYS,
  PUBLIC_SETTING_KEYS,
  PUBLIC_VIDEOS_LIMIT,
  SETTING_META,
  YOUTUBE_ID,
  compareClassNames,
  PUBLIC_GRADE_LEVELS,
  type PublicGradeDto,
  type PublicGradeLevel,
  type PublicGradesDto,
  type PublicStatsDto,
  type PublicVideoDto,
  type AdmissionStatDto,
  type GalleryItemDto,
  type PublicPostDto,
  type PublicPostListDto,
  type PublicPostSummaryDto,
  type PublicSettingsDto,
} from '@pvh/shared';
import { RateLimitService } from '../../infrastructure/rate-limit/rate-limit.service.js';
import type { ImageSize } from '../../common/utils/image-dimensions.js';
import { stripHtml } from '../../common/utils/sanitize-content.js';
import { contentWithImageSizes, imageSizesByUrl } from '../media/media-sizes.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { LocalStorageService } from '../../infrastructure/storage/local-storage.service.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import type { ListPublicPostsQuery } from './dto/public.dto.js';
import { activeEnrollmentWhere } from '../academic/enrollment.js';
import { GUEST, publishedWhere } from '../library/library-audience.js';
import { findPublishedImage, findPublishedMedia } from './published-image.js';
import { className } from '../academic/class-name.js';

const WITH_RELATIONS = {
  author: { select: { fullName: true } },
  category: { select: { name: true, slug: true } },
} satisfies Prisma.PostInclude;

type PublishedPost = Prisma.PostGetPayload<{ include: typeof WITH_RELATIONS }>;

const EXCERPT_LENGTH = 160;
const GALLERY_LIMIT = 60;
const RELATED_LIMIT = 5;
// Tải tệp đính kèm: tối đa 60 lần/phút mỗi IP (RateLimitService, đếm trong Redis).
const DOWNLOADS_PER_MINUTE = 60;

// Tệp đính kèm để tải về: driver local gửi thẳng file, R2 chuyển hướng tới URL ký sẵn có Content-Disposition: attachment.
export type AttachmentDownload =
  | { kind: 'redirect'; url: string }
  | { kind: 'file'; root: string; key: string; mimeType: string; filename: string };
// Địa chỉ trong thuộc tính src của nội dung bài (đã được lọc phía server khi lưu).
const SRC_ATTR = /\bsrc="([^"]+)"/g;
// Khối YouTube trong nội dung bài (bộ lọc chỉ giữ id 11 ký tự; kiểm lại bằng YOUTUBE_ID khi đọc).
const YOUTUBE_ATTR = /data-youtube-id="([^"]+)"/g;

// F01–F07 – dữ liệu cho website công khai. Chỉ trả bài PUBLISHED và không lộ thông tin cá nhân.
@Injectable()
export class PublicSiteService {
  // Mỗi IP chỉ tính một lượt xem cho một bài trong 30 phút.
  constructor(
    private readonly prisma: PrismaService,
    private readonly limits: RateLimitService,
    private readonly storage: StorageService,
  ) {}

  async listPosts(query: ListPublicPostsQuery): Promise<PublicPostListDto> {
    const categoryIds = query.category
      ? await this.categoryAndDescendants(query.category)
      : undefined;
    const where: Prisma.PostWhereInput = {
      status: 'PUBLISHED',
      categoryId: categoryIds ? { in: categoryIds } : undefined,
      OR: query.q
        ? [
            { title: { contains: query.q, mode: 'insensitive' } },
            { summary: { contains: query.q, mode: 'insensitive' } },
            { content: { contains: query.q, mode: 'insensitive' } },
          ]
        : undefined,
    };
    const [total, posts] = await Promise.all([
      this.prisma.post.count({ where }),
      this.prisma.post.findMany({
        where,
        include: WITH_RELATIONS,
        orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    const sizeOf = await imageSizesByUrl(this.prisma, this.storage, posts.map((p) => p.thumbnailUrl));
    return {
      items: posts.map((p) => toSummary(p, sizeOf)),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  // Bài chưa đăng, đã gỡ hoặc không có đều trả 404 như nhau.
  async getPost(slug: string): Promise<PublicPostDto> {
    const post = await this.prisma.post.findFirst({
      where: { slug, status: 'PUBLISHED' },
      include: {
        ...WITH_RELATIONS,
        attachments: { orderBy: { sortOrder: 'asc' }, include: { media: { select: { mimeType: true, size: true } } } },
      },
    });
    if (!post) throw new NotFoundException('Không tìm thấy bài viết');
    // Bài liên quan: cùng chuyên mục, đã đăng, mới nhất, trừ bài hiện tại.
    const related = post.categoryId
      ? await this.prisma.post.findMany({
          where: { status: 'PUBLISHED', categoryId: post.categoryId, id: { not: post.id } },
          include: WITH_RELATIONS,
          orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
          take: RELATED_LIMIT,
        })
      : [];
    // Bước 50: kích thước ảnh chèn lúc đọc (nội dung trong CSDL không đổi).
    const [sizeOf, content] = await Promise.all([
      imageSizesByUrl(this.prisma, this.storage, [post.thumbnailUrl, ...related.map((r) => r.thumbnailUrl)]),
      contentWithImageSizes(this.prisma, this.storage, post.content),
    ]);
    return {
      ...toSummary(post, sizeOf),
      summary: post.summary,
      content,
      authorName: post.author.fullName,
      thumbnailCaption: post.thumbnailCaption,
      revisedAt: post.revisedAt?.toISOString() ?? null,
      attachments: post.attachments.map((a) => ({
        id: a.mediaId.toString(),
        name: a.displayName,
        mimeType: a.media.mimeType,
        size: a.media.size,
      })),
      related: related.map((r) => toSummary(r, sizeOf)),
    };
  }

  // Tải một tệp đính kèm của bài đã đăng. Không phải tệp của bài đã đăng → 404 như nhau.
  async attachmentDownload(slug: string, mediaId: string, ip: string): Promise<AttachmentDownload> {
    const { count } = await this.limits.increment('attachment-download', ip, 60);
    if (count > DOWNLOADS_PER_MINUTE) {
      throw new HttpException('Bạn tải tệp quá nhanh, vui lòng thử lại sau ít phút', HttpStatus.TOO_MANY_REQUESTS);
    }
    const attachment = /^\d{1,18}$/.test(mediaId)
      ? await this.prisma.postAttachment.findFirst({
          where: { mediaId: BigInt(mediaId), post: { slug, status: 'PUBLISHED' }, media: { status: 'READY', kind: 'DOCUMENT' } },
          include: { media: { select: { storageKey: true, mimeType: true } } },
        })
      : null;
    if (!attachment) throw new NotFoundException('Không tìm thấy tệp đính kèm');
    const { storageKey: key, mimeType } = attachment.media;
    const filename = withExtension(attachment.displayName, mimeType);
    const url = await this.storage.presignDownload(key, mimeType, filename);
    if (url) return { kind: 'redirect', url };
    if (!(this.storage instanceof LocalStorageService)) throw new NotFoundException('Không tìm thấy tệp đính kèm');
    return { kind: 'file', root: this.storage.dir, key, mimeType, filename };
  }

  async recordView(slug: string, ip: string): Promise<void> {
    const { count } = await this.limits.increment('view', `${ip}|${slug}`, 30 * 60);
    if (count > 1) return;
    await this.prisma.post.updateMany({
      where: { slug, status: 'PUBLISHED' },
      data: { viewCount: { increment: 1 } },
    });
  }

  async admission(): Promise<AdmissionStatDto[]> {
    const stats = await this.prisma.admissionQuota.findMany({
      include: { schoolYear: { select: { name: true } }, benchmarks: true },
      orderBy: { schoolYear: { name: 'desc' } },
    });
    return stats.map((s) => {
      const benchmark = (wishNo: number) => {
        const row = s.benchmarks.find((b) => b.wishNo === wishNo);
        return row ? Number(row.benchmark) : null;
      };
      return {
        schoolYear: s.schoolYear.name,
        quota: s.quota,
        benchmarkNv1: benchmark(1),
        benchmarkNv2: benchmark(2),
        benchmarkNv3: benchmark(3),
        note: s.note,
      };
    });
  }

  // Chỉ các khóa trong danh sách cho phép; khóa khác của system_settings không bao giờ ra công khai.
  async settings(): Promise<PublicSettingsDto> {
    const rows = await this.prisma.systemSetting.findMany({
      where: { key: { in: [...PUBLIC_SETTING_KEYS, ...PUBLIC_HOME_KEYS, 'site.hero_media_id', 'site.hero_video_id'] } },
    });
    const stored = new Map(rows.map((r) => [r.key, r.value]));
    const out: PublicSettingsDto = Object.fromEntries(
      PUBLIC_SETTING_KEYS.flatMap((k) => (stored.has(k) ? [[k, stored.get(k)!]] : [])),
    );
    // Bước 49: khoá banner/khối trang chủ luôn có giá trị (đã lưu hoặc mặc định) để web không phải biết mặc định.
    for (const key of PUBLIC_HOME_KEYS) out[key] = stored.get(key) ?? SETTING_META[key].defaultValue;
    // Ảnh/video banner: chỉ trả URL (không lộ mã media) khi media còn nằm trong một bài đã đăng.
    const hero = stored.get('site.hero_media_id');
    const image = hero ? await findPublishedImage(this.prisma, hero) : null;
    if (image) out['site.hero_image_url'] = image.url;
    const videoId = stored.get('site.hero_video_id');
    const video = videoId ? await findPublishedMedia(this.prisma, videoId, 'VIDEO') : null;
    if (video) {
      out['site.hero_video_url'] = video.url;
      if (video.postSlug) out['site.hero_video_post'] = video.postSlug;
    }
    // Bước 41: cờ hiển thị ô "Hỏi nhà trường" (đổi cấu hình nào cũng làm mới cache "settings" của web).
    const switches = await this.prisma.systemSetting.findMany({ where: { key: { in: ['agent.enabled', 'agent.public_enabled'] } } });
    const on = (key: 'agent.enabled' | 'agent.public_enabled') => (switches.find((s) => s.key === key)?.value ?? SETTING_META[key].defaultValue) === 'true';
    out['site.assistant_enabled'] = String(on('agent.enabled') && on('agent.public_enabled'));
    return out;
  }

  // Ảnh/video đại diện và chèn trong các bài đã đăng (media của bài nháp không lộ ra). Chỉ trả file của hệ thống
  // đã hoàn tất kiểm tra (bản ghi media READY).
  async gallery(): Promise<GalleryItemDto[]> {
    const posts = await this.prisma.post.findMany({
      where: { status: 'PUBLISHED' },
      orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
      take: 100,
      select: { slug: true, title: true, thumbnailUrl: true, content: true },
    });
    const firstPostOfKey = new Map<string, { slug: string; title: string }>();
    for (const post of posts) {
      const urls = [
        ...(post.thumbnailUrl ? [post.thumbnailUrl] : []),
        ...[...post.content.matchAll(SRC_ATTR)].map((m) => m[1].replaceAll('&amp;', '&')),
      ];
      for (const url of urls) {
        const key = this.storage.keyFromUrl(url);
        if (key && !firstPostOfKey.has(key)) firstPostOfKey.set(key, { slug: post.slug, title: post.title });
      }
    }
    if (firstPostOfKey.size === 0) return [];
    const rows = await this.prisma.media.findMany({
      where: { storageKey: { in: [...firstPostOfKey.keys()] }, status: 'READY', kind: { in: ['IMAGE', 'VIDEO'] } },
      select: { id: true, storageKey: true, url: true, kind: true, size: true, width: true, height: true },
    });
    const byKey = new Map(rows.map((r) => [r.storageKey, r]));
    const items: GalleryItemDto[] = [];
    for (const [key, post] of firstPostOfKey) {
      const row = byKey.get(key);
      if (row && row.kind !== 'DOCUMENT')
        items.push({
          mediaId: row.id.toString(),
          url: row.url,
          kind: row.kind,
          postSlug: post.slug,
          postTitle: post.title,
          size: row.size,
          width: row.kind === 'IMAGE' ? row.width : null,
          height: row.kind === 'IMAGE' ? row.height : null,
        });
      if (items.length >= GALLERY_LIMIT) break;
    }
    return items;
  }

  // Bước 49 – dải số liệu trang chủ: chỉ tổng số, không danh sách, không dữ liệu cá nhân.
  async stats(): Promise<PublicStatsDto> {
    const year = await this.prisma.schoolYear.findFirst({ where: { isCurrent: true }, select: { id: true } });
    const [students, classes, libraryItems, upcomingEvents] = await Promise.all([
      year
        ? this.prisma.classEnrollment.count({ where: activeEnrollmentWhere({ class: { schoolYearId: year.id }, student: { status: { not: 'LOCKED' } } }) })
        : 0,
      year ? this.prisma.schoolClass.count({ where: { schoolYearId: year.id } }) : 0,
      this.prisma.libraryItem.count({ where: publishedWhere(GUEST) }),
      // Cùng điều kiện "sắp tới" với GET /events: chưa kết thúc (gồm sự kiện đang diễn ra).
      this.prisma.event.count({ where: { audience: 'SCHOOL', endAt: { gte: new Date() } } }),
    ]);
    return { students, classes, libraryItems, upcomingEvents };
  }

  // Bước 57 – mục "Khối lớp": năm hiện hành, luôn đủ 3 khối. Chỉ tổng số học sinh theo khối (cùng điều kiện với stats()),
  // tên lớp + buổi + tổ hợp, định mức môn theo khối, số tài liệu khách xem được theo khối nội dung (cùng điều kiện với
  // GET /public/library/items?gradeLevel=N nên khớp /thu-vien?khoi=N). Không chủ nhiệm, sĩ số lớp, id, dữ liệu cá nhân.
  async grades(): Promise<PublicGradesDto> {
    const year = await this.prisma.schoolYear.findFirst({ where: { isCurrent: true }, select: { id: true, name: true } });
    const libraryCounts = await Promise.all(
      PUBLIC_GRADE_LEVELS.map((level) => this.prisma.libraryItem.count({ where: { AND: [publishedWhere(GUEST), { gradeLevel: level }] } })),
    );
    const empty = (level: PublicGradeLevel, i: number): PublicGradeDto => ({
      level,
      classCount: 0,
      studentCount: 0,
      classes: [],
      subjects: [],
      libraryCount: libraryCounts[i],
    });
    if (!year) return { schoolYear: null, grades: PUBLIC_GRADE_LEVELS.map(empty) };

    const levels = { in: [...PUBLIC_GRADE_LEVELS] };
    const [classes, enrolled, quotas] = await Promise.all([
      this.prisma.schoolClass.findMany({
        where: { schoolYearId: year.id, grade: { level: levels } },
        select: { id: true, section: true, sessions: true, combination: { select: { name: true } }, grade: { select: { level: true } } },
      }),
      this.prisma.classEnrollment.groupBy({
        by: ['classId'],
        where: activeEnrollmentWhere({ class: { schoolYearId: year.id }, student: { status: { not: 'LOCKED' } } }),
        _count: { _all: true },
      }),
      this.prisma.subjectPeriodQuota.findMany({
        where: { schoolYearId: year.id, grade: { level: levels } },
        select: { periodsPerWeek: true, grade: { select: { level: true } }, subject: { select: { name: true, isElective: true } } },
      }),
    ]);
    // Đếm theo lớp chỉ để cộng lên khối: sĩ số từng lớp không bao giờ ra khỏi hàm này.
    const perClass = new Map(enrolled.map((e) => [e.classId, e._count._all]));
    return {
      schoolYear: year.name,
      grades: PUBLIC_GRADE_LEVELS.map((level, i) => {
        const own = classes.filter((c) => c.grade.level === level).sort((a, b) => compareClassNames(className(a), className(b)));
        const subjects = quotas
          .filter((q) => q.grade.level === level)
          .map((q) => ({ name: q.subject.name, periodsPerWeek: q.periodsPerWeek, elective: q.subject.isElective }))
          .sort((a, b) => Number(a.elective) - Number(b.elective) || a.name.localeCompare(b.name, 'vi'));
        return {
          ...empty(level, i),
          classCount: own.length,
          studentCount: own.reduce((sum, c) => sum + (perClass.get(c.id) ?? 0), 0),
          classes: own.map((c) => ({ name: className(c), sessions: c.sessions, subjectCombo: c.combination?.name ?? null })),
          subjects,
        };
      }),
    };
  }

  // Bước 49 – video hoạt động: video trong kho nằm trong bài đã đăng và id YouTube nhúng trong bài đã đăng (mới nhất trước).
  // Không trả URL ngoài: YouTube chỉ có id, web tự dựng iframe youtube-nocookie khi người xem bấm.
  async videos(): Promise<PublicVideoDto[]> {
    const posts = await this.prisma.post.findMany({
      where: { status: 'PUBLISHED' },
      orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
      take: 100,
      select: { slug: true, title: true, content: true },
    });
    const keysOf = posts.map((post) => [
      ...new Set(
        [...post.content.matchAll(SRC_ATTR)].flatMap((m) => {
          const key = this.storage.keyFromUrl(m[1].replaceAll('&amp;', '&'));
          return key ? [key] : [];
        }),
      ),
    ]);
    const allKeys = [...new Set(keysOf.flat())];
    const videos = allKeys.length
      ? await this.prisma.media.findMany({
          where: { storageKey: { in: allKeys }, status: 'READY', kind: 'VIDEO' },
          select: { storageKey: true, url: true },
        })
      : [];
    const urlOfKey = new Map(videos.map((v) => [v.storageKey, v.url]));
    const out: PublicVideoDto[] = [];
    const seen = new Set<string>();
    for (const [i, post] of posts.entries()) {
      const base = { postSlug: post.slug, postTitle: post.title };
      for (const key of keysOf[i]!) {
        const url = urlOfKey.get(key);
        if (url && !seen.has(key)) {
          seen.add(key);
          out.push({ kind: 'FILE', url, ...base });
        }
      }
      for (const m of post.content.matchAll(YOUTUBE_ATTR)) {
        const id = m[1]!;
        if (YOUTUBE_ID.test(id) && !seen.has(`yt:${id}`)) {
          seen.add(`yt:${id}`);
          out.push({ kind: 'YOUTUBE', youtubeId: id, ...base });
        }
      }
      if (out.length >= PUBLIC_VIDEOS_LIMIT) break;
    }
    return out.slice(0, PUBLIC_VIDEOS_LIMIT);
  }

  // Chuyên mục theo slug cùng mọi chuyên mục con cháu; không có → danh sách rỗng (kết quả rỗng).
  private async categoryAndDescendants(slug: string): Promise<bigint[]> {
    const all = await this.prisma.category.findMany({
      select: { id: true, parentId: true, slug: true },
    });
    const root = all.find((c) => c.slug === slug);
    if (!root) return [];
    const ids = [root.id];
    for (let i = 0; i < ids.length; i++) {
      for (const c of all) if (c.parentId === ids[i]) ids.push(c.id);
    }
    return ids;
  }
}

function toSummary(post: PublishedPost, sizeOf: (url: string | null) => ImageSize | null): PublicPostSummaryDto {
  const thumb = sizeOf(post.thumbnailUrl);
  return {
    id: post.id.toString(),
    slug: post.slug,
    title: post.title,
    excerpt: post.summary || excerptOf(post.content),
    thumbnailUrl: post.thumbnailUrl,
    thumbnailWidth: thumb?.width ?? null,
    thumbnailHeight: thumb?.height ?? null,
    categoryName: post.category?.name ?? null,
    categorySlug: post.category?.slug ?? null,
    // Bài PUBLISHED luôn có published_at; dự phòng bằng created_at cho dữ liệu cũ.
    publishedAt: (post.publishedAt ?? post.createdAt).toISOString(),
    viewCount: post.viewCount,
  };
}

// Tên tải về luôn có đuôi đúng loại thật (nhận dạng lúc tải lên), kể cả khi tên hiển thị không có hoặc khác đuôi.
function withExtension(name: string, mimeType: string): string {
  const ext = MEDIA_DOCUMENT_EXTENSIONS[(MEDIA_DOCUMENT_MIME_TYPES as readonly string[]).indexOf(mimeType)] ?? 'bin';
  return name.toLowerCase().endsWith(`.${ext}`) ? name : `${name}.${ext}`;
}

function excerptOf(html: string): string {
  const text = stripHtml(html).replace(/\s+/g, ' ');
  return text.length > EXCERPT_LENGTH
    ? `${text.slice(0, EXCERPT_LENGTH).trimEnd()}…`
    : text;
}
