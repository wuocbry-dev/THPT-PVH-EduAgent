import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  cleanAttachmentName,
  POST_ATTACHMENTS_MAX,
  POST_STATUS_NAMES,
  type PostAction,
  type PostAttachmentInput,
  type PostDto,
  type PostRevisionDiffDto,
  type PostRevisionDto,
  type PostStatus,
} from '@pvh/shared';
import { assertPermission, can } from '../../common/guards/permission.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { parseId } from '../../common/utils/parse-id.js';
import {
  isBlankContent,
  sanitizeContent,
  stripHtml,
} from '../../common/utils/sanitize-content.js';
import { slugify } from '../../common/utils/slugify.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { QueueService } from '../../infrastructure/queue/queue.service.js';
import { RevalidateService } from '../../infrastructure/revalidate/revalidate.service.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import {
  AuditLogService,
  type AuditChannel,
} from '../audit-log/audit-log.service.js';
import { MediaService } from '../media/media.service.js';
import { contentWithImageSizes } from '../media/media-sizes.js';
import { contentMark, NotificationsService } from '../notifications/notifications.service.js';
import {
  collectMediaRefs,
  mediaIdsInContent,
  normalizePostHtml,
  PostContentError,
  type ResolvedMedia,
} from './post-content.js';
import { diffBlocks, revisionMediaIds } from './post-diff.js';
import {
  actorMay,
  allowedActions,
  DELETE_PERMISSION,
  nextStatus,
  PostTransitionError,
  POST_RULES,
} from './posts.state-machine.js';
import { mediaUrl, OF_KIND, type MediaFile } from '../media/media-file.js';
import { withHistoryPurge } from '../../infrastructure/database/purge-history.js';

const WITH_RELATIONS = {
  author: { select: { fullName: true } },
  category: { select: { name: true } },
  thumbnail: { select: { storageKey: true } },
  attachments: {
    orderBy: { sortOrder: 'asc' },
    include: { media: { select: { mimeType: true, size: true } } },
  },
} satisfies Prisma.PostInclude;

type PostRow = Prisma.PostGetPayload<{ include: typeof WITH_RELATIONS }>;

// Bước 30 – dữ liệu một bài nháp. Web (POST/PATCH /posts) và AI (create_post_with_media, update_post_draft,
// create_and_publish_post) cùng đi qua PostsService.createDraft/update → prepareDraft: một đường lưu duy nhất.
export interface DraftInput {
  title: string;
  summary?: string | null;
  // HTML theo cú pháp khối POST_BLOCKS; ảnh/video tham chiếu bằng data-media-id.
  content: string;
  categoryId?: string | null;
  thumbnailMediaId?: string | null;
  // Chỉ để tương thích form web cũ (ảnh đại diện theo URL của ảnh đã tải lên).
  thumbnailUrl?: string | null;
  thumbnailCaption?: string | null;
  attachments?: PostAttachmentInput[];
  // Media gửi kèm (AI/Telegram). Ảnh/video chưa được đặt trong nội dung thì nối cuối bài (album); tệp thì thành đính kèm.
  mediaIds?: string[];
}

interface PreparedAttachment {
  mediaId: bigint;
  displayName: string;
}

interface PreparedDraft {
  content?: string;
  thumbnailMediaId?: bigint | null;
  attachments?: PreparedAttachment[];
  images: number;
  videos: number;
}

export interface ActionMeta {
  ip?: string;
  channel?: AuditChannel;
}

// Bước 36: tuỳ chọn của đường sửa bài.
export interface UpdateOptions {
  // Web (PATCH /posts/:id): người có post:edit:any sửa bài chờ duyệt/hẹn giờ/đã đăng (thao tác `revise`). Tool AI không bật,
  // nên AI vẫn chỉ sửa bài nháp của chính người ra lệnh (giữ hẹp bề mặt tấn công).
  allowRevise?: boolean;
  // Ghi chú của phiên bản (vd. "Sửa lỗi chính tả", "Khôi phục bản 3").
  note?: string | null;
  // Media được dùng lại dù không do người sửa tải lên (khôi phục: media đã có trong các phiên bản của bài).
  extraMedia?: Set<string>;
}

// Dữ liệu kèm theo các thao tác chuyển trạng thái.
export interface ActionInput {
  publishAt?: Date;
  reason?: string;
}

const MAX_LIST = 100;
const DELETE_FORBIDDEN = 'Chỉ Ban giám hiệu được xoá vĩnh viễn bài viết';

// Người nghe sự kiện "bài vừa chuyển sang chờ duyệt" (bot Telegram báo người duyệt). Chạy nền, lỗi không ảnh hưởng.
export type SubmittedListener = (postId: string) => Promise<unknown>;
// Bước 54: bài bị gỡ khỏi website hoặc xoá vĩnh viễn (mạng xã hội huỷ bài đang hẹn, báo người hẹn).
export type RemovedListener = (postId: bigint, kind: 'unpublish' | 'delete') => Promise<unknown>;

// F12 – vòng đời bài viết. Luật chuyển trạng thái nằm ở posts.state-machine.ts.
@Injectable()
export class PostsService {
  private readonly logger = new Logger(PostsService.name);
  private readonly submittedListeners: SubmittedListener[] = [];
  private readonly removedListeners: RemovedListener[] = [];

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
    private readonly revalidate: RevalidateService,
    private readonly queue: QueueService,
    private readonly notifications: NotificationsService,
    private readonly storage: StorageService,
    private readonly media: MediaService,
  ) {}

  onSubmitted(listener: SubmittedListener): void {
    this.submittedListeners.push(listener);
  }

  onRemoved(listener: RemovedListener): void {
    this.removedListeners.push(listener);
  }

  // Chờ listener chạy xong (xoá vĩnh viễn: trước khi xoá để còn liên kết); lỗi của listener chỉ ghi log.
  private async emitRemoved(postId: bigint, kind: 'unpublish' | 'delete'): Promise<void> {
    for (const listener of this.removedListeners) {
      await listener(postId, kind).catch((err) => this.logger.error(`Không xử lý được việc gỡ bài ${postId}: ${String(err)}`));
    }
  }

  // Người có post:approve thấy mọi bài; người còn lại chỉ thấy bài của mình.
  async list(
    user: AuthUser,
    status?: PostStatus,
    categoryId?: string,
  ): Promise<PostDto[]> {
    assertPermission(user, 'post:create');
    const posts = await this.prisma.post.findMany({
      where: {
        status,
        categoryId: categoryId ? parseId(categoryId) : undefined,
        authorId: can(user, 'post:approve') ? undefined : BigInt(user.id),
      },
      orderBy: { createdAt: 'desc' },
      take: MAX_LIST,
      include: WITH_RELATIONS,
    });
    return posts.map((p) => toPostDto(this.storage, p, user));
  }

  async get(user: AuthUser, id: string): Promise<PostDto> {
    assertPermission(user, 'post:create');
    const post = await this.findOrThrow(id);
    if (!can(user, 'post:approve') && post.authorId.toString() !== user.id) {
      throw new ForbiddenException('Bạn không có quyền xem bài viết này');
    }
    // Bước 50: người duyệt/biên tập thấy đúng bố cục ảnh như trang công khai (lúc lưu normalizePostHtml bỏ width/height).
    const dto = toPostDto(this.storage, post, user);
    return { ...dto, content: await contentWithImageSizes(this.prisma, this.storage, dto.content) };
  }

  countByStatus(status: PostStatus): Promise<number> {
    return this.prisma.post.count({ where: { status } });
  }

  // Tạo bài nháp: đường lưu chung của web và AI (prepareDraft → sanitizeContent → bài + tệp đính kèm).
  async createDraft(
    user: AuthUser,
    input: DraftInput,
    meta: ActionMeta = {},
  ): Promise<PostDto> {
    assertPermission(user, 'post:create');
    const title = stripHtml(input.title);
    const prepared = await this.prepareDraft(user, { ...input, title }, null);
    const categoryId = await this.categoryIdOrThrow(input.categoryId);
    const slug = await this.uniqueSlug(input.title);
    const post = await this.prisma.$transaction(async (tx) => {
      const created = await tx.post.create({
        data: {
          title,
          summary: input.summary ? stripHtml(input.summary) : null,
          content: prepared.content!,
          thumbnailMediaId: prepared.thumbnailMediaId ?? null,
          thumbnailCaption: cleanCaption(input.thumbnailCaption),
          categoryId,
          slug,
          authorId: BigInt(user.id),
          source: meta.channel === 'telegram' ? 'TELEGRAM' : 'WEB',
        },
      });
      await writeAttachments(tx, created.id, prepared.attachments ?? []);
      const row = await tx.post.findUniqueOrThrow({ where: { id: created.id }, include: WITH_RELATIONS });
      await addRevision(tx, row, BigInt(user.id), null);
      return row;
    });
    await this.record(user, 'create', post, meta, {
      title: post.title,
      images: prepared.images,
      videos: prepared.videos,
      attachments: prepared.attachments?.length ?? 0,
    });
    return toPostDto(this.storage, post, user);
  }

  // Bài nháp do agent tạo (Telegram/web). Ảnh/video đặt tại chỗ trong nội dung bằng data-media-id; media gửi kèm mà nội
  // dung không dùng tới thì nối cuối bài thành album (phương án dự phòng). Ảnh đại diện: `thumbnailMediaId`, không có thì
  // ảnh đầu tiên. Không đăng. Gọi lặp với cùng tiêu đề trong 10 phút (agent gọi lại tool, tin gửi lại) trả về chính bài
  // đã tạo, không tạo bài thứ hai.
  async createDraftWithMedia(
    user: AuthUser,
    input: DraftInput,
    meta: ActionMeta = {},
  ): Promise<PostDto & { duplicate: boolean }> {
    assertPermission(user, 'post:create');
    const title = stripHtml(input.title);
    const recent = await this.prisma.post.findFirst({
      where: {
        authorId: BigInt(user.id),
        title,
        status: 'DRAFT',
        createdAt: { gt: new Date(Date.now() - 10 * 60 * 1000) },
      },
      include: WITH_RELATIONS,
      orderBy: { id: 'desc' },
    });
    if (recent) return { ...toPostDto(this.storage, recent, user), duplicate: true };

    const post = await this.createDraft(user, { ...input, thumbnailMediaId: await this.defaultThumbnail(user, input) }, meta);
    return { ...post, duplicate: false };
  }

  // Kiểm tra trước một bài sắp được tạo (agent đề xuất "tạo và đăng" chờ xác nhận): quyền, media, nội dung, chuyên mục.
  // Chưa tạo gì; trả dữ liệu để hiển thị cho người dùng soát trước khi xác nhận.
  async previewNewPost(
    user: AuthUser,
    input: DraftInput,
  ): Promise<{ title: string; summary: string; categoryName: string | null; images: number; videos: number; attachments: number }> {
    assertPermission(user, 'post:create');
    const title = stripHtml(input.title);
    const prepared = await this.prepareDraft(user, { ...input, title }, null);
    const category = input.categoryId
      ? await this.prisma.category.findUnique({ where: { id: parseId(input.categoryId) } })
      : null;
    if (input.categoryId && !category) throw new BadRequestException('Chuyên mục không tồn tại');
    const text = stripHtml(prepared.content ?? '').replace(/\s+/g, ' ');
    return {
      title,
      summary: input.summary ? stripHtml(input.summary) : text.length > 150 ? `${text.slice(0, 150).trimEnd()}…` : text,
      categoryName: category?.name ?? null,
      images: prepared.images,
      videos: prepared.videos,
      attachments: prepared.attachments?.length ?? 0,
    };
  }

  // Bài của chính người dùng (tool get_post_draft của agent): xem nội dung hiện tại trước khi sửa.
  async getOwn(user: AuthUser, id: string): Promise<PostDto> {
    assertPermission(user, 'post:create');
    const post = await this.findOrThrow(id);
    if (post.authorId.toString() !== user.id) {
      throw new ForbiddenException('Chỉ xem được bài viết của chính bạn');
    }
    return toPostDto(this.storage, post, user);
  }

  // ── Đường lưu chung (bước 30) ────────────────────────────────────────────────────────────────

  // Chuẩn hoá nội dung, giải tham chiếu media (id → URL do server dựng), kiểm tra ảnh đại diện và tệp đính kèm.
  // Chỉ xử lý trường có trong `input`; `existing` là bài đang sửa (media đã thuộc bài được dùng lại).
  private async prepareDraft(
    user: AuthUser,
    input: Partial<DraftInput> & { title: string },
    existing: PostRow | null,
    extraMedia?: Set<string>,
  ): Promise<PreparedDraft> {
    const keyFromUrl = (url: string) => this.storage.keyFromUrl(url);
    const inPost = existing ? await this.mediaIdsOfPost(existing) : new Set<string>();
    for (const id of extraMedia ?? []) inPost.add(id);
    const out: PreparedDraft = { images: 0, videos: 0 };
    const extraIds = input.mediaIds ?? [];
    let extraDocs: MediaFile[] = [];

    if (input.content !== undefined || extraIds.length > 0) {
      const html = input.content ?? existing?.content ?? '';
      const refs = collectMediaRefs(html, keyFromUrl);
      const legacy = refs.keys.length
        ? await this.prisma.media.findMany({ where: { storageKey: { in: refs.keys }, status: 'READY' } })
        : [];
      const idOfKey = new Map(legacy.map((m) => [m.storageKey, m.id.toString()]));
      const contentIds = [...refs.ids.filter((id) => /^\d{1,18}$/.test(id)), ...idOfKey.values()];
      const rows = await this.media.resolveForPost(user, [...contentIds, ...extraIds], { inPost });
      const used = new Set(contentIds);
      const unused = rows.filter((r) => !used.has(r.id.toString()));
      extraDocs = unused.filter((r) => r.kind === 'DOCUMENT');
      const fallback = this.media.mediaHtml(unused.filter((r) => r.kind !== 'DOCUMENT'));
      const media = new Map<string, ResolvedMedia>(
        rows.map((r) => [r.id.toString(), { kind: r.kind, url: this.storage.contentUrl(r.storageKey) }]),
      );
      let normalized: string;
      try {
        normalized = normalizePostHtml(html + fallback, { media, idOfKey, keyFromUrl, title: input.title });
      } catch (err) {
        if (err instanceof PostContentError) throw new BadRequestException(err.message);
        throw err;
      }
      out.content = this.cleanContent(normalized);
      out.images = (out.content.match(/<img\b/g) ?? []).length;
      out.videos = (out.content.match(/<video\b/g) ?? []).length;
    }

    if (input.thumbnailMediaId !== undefined) {
      if (!input.thumbnailMediaId) out.thumbnailMediaId = null;
      else {
        const [thumb] = await this.media.resolveForPost(user, [input.thumbnailMediaId], { inPost });
        if (thumb.kind !== 'IMAGE') throw new BadRequestException('Ảnh đại diện phải là ảnh');
        out.thumbnailMediaId = thumb.id;
      }
    } else if (input.thumbnailUrl !== undefined) {
      out.thumbnailMediaId = await this.thumbnailOrThrow(input.thumbnailUrl);
    }

    if (input.attachments !== undefined || extraDocs.length > 0) {
      const base: PostAttachmentInput[] =
        input.attachments ?? existing?.attachments.map((a) => ({ mediaId: a.mediaId.toString(), name: a.displayName })) ?? [];
      const list: PostAttachmentInput[] = [...base, ...extraDocs.map((d) => ({ mediaId: d.id.toString() }))].filter(
        (a, i, all) => all.findIndex((b) => b.mediaId === a.mediaId) === i,
      );
      if (list.length > POST_ATTACHMENTS_MAX) {
        throw new BadRequestException(`Mỗi bài tối đa ${POST_ATTACHMENTS_MAX} tệp đính kèm`);
      }
      const rows = await this.media.resolveForPost(user, list.map((a) => a.mediaId), { inPost });
      const notDocs = rows.filter((r) => r.kind !== 'DOCUMENT');
      if (notDocs.length > 0) {
        throw new BadRequestException(
          `Tệp đính kèm chỉ nhận PDF, DOCX, XLSX, PPTX (mã ${notDocs.map((r) => r.id).join(', ')} là ảnh/video: hãy đặt vào nội dung)`,
        );
      }
      out.attachments = list.map((a, i) => ({
        mediaId: BigInt(a.mediaId),
        displayName: cleanAttachmentName(a.name ?? '') || `Tệp đính kèm ${i + 1}`,
      }));
    }
    return out;
  }

  // Media đã thuộc bài (nội dung, ảnh đại diện, tệp đính kèm): tác giả được dùng lại kể cả khi do người khác tải lên.
  private async mediaIdsOfPost(post: PostRow): Promise<Set<string>> {
    const ids = new Set([...mediaIdsInContent(post.content), ...post.attachments.map((a) => a.mediaId.toString())]);
    const keys = collectMediaRefs(post.content, (url) => this.storage.keyFromUrl(url)).keys;
    if (post.thumbnailMediaId) ids.add(post.thumbnailMediaId.toString());
    if (keys.length > 0) {
      const rows = await this.prisma.media.findMany({ where: { storageKey: { in: keys } }, select: { id: true } });
      for (const r of rows) ids.add(r.id.toString());
    }
    return ids;
  }

  // Ảnh đại diện mặc định cho bài do agent tạo: ảnh đầu tiên trong media gửi kèm, không có thì trong nội dung.
  private async defaultThumbnail(user: AuthUser, input: DraftInput): Promise<string | null | undefined> {
    if (input.thumbnailMediaId || input.thumbnailUrl) return input.thumbnailMediaId;
    const ids = [...(input.mediaIds ?? []), ...mediaIdsInContent(input.content)];
    const rows = await this.media.resolveForPost(user, ids);
    return rows.find((r) => r.kind === 'IMAGE')?.id.toString() ?? null;
  }

  // Danh mục để agent chọn chuyên mục khi tạo bài (dữ liệu công khai).
  async listCategories(): Promise<{ id: string; name: string; slug: string }[]> {
    const rows = await this.prisma.category.findMany({ orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] });
    return rows.map((c) => ({ id: c.id.toString(), name: c.name, slug: c.slug }));
  }

  // Tác giả sửa bài khi DRAFT hoặc REJECTED (bài bị từ chối sửa xong thì về nháp).
  // Web PATCH /posts/:id: tác giả sửa nháp/bài bị từ chối, hoặc người có post:edit:any chỉnh sửa bài chờ duyệt/hẹn giờ/đã đăng.
  async update(
    user: AuthUser,
    id: string,
    input: Partial<DraftInput> & { revisionNote?: string | null },
    meta: ActionMeta = {},
  ): Promise<PostDto> {
    const { revisionNote, ...fields } = input;
    return (await this.updateDraft(user, id, fields, meta, { allowRevise: true, note: revisionNote ?? null })).post;
  }

  // Sửa bài (web PATCH /posts/:id và tool update_post_draft của agent): cùng đường lưu với lúc tạo. Không có trường nào
  // thay đổi thì không ghi gì (gọi lại cùng nội dung không tạo bản sửa trùng, không ghi audit).
  async updateDraft(
    user: AuthUser,
    id: string,
    input: Partial<DraftInput>,
    meta: ActionMeta = {},
    opts: UpdateOptions = {},
  ): Promise<{ post: PostDto; changed: string[] }> {
    assertPermission(user, 'post:create');
    const post = await this.findOrThrow(id);
    const action: 'edit' | 'revise' = opts.allowRevise && POST_RULES.revise.from.includes(post.status) ? 'revise' : 'edit';
    if (action === 'revise' && !can(user, 'post:edit:any')) {
      throw new ForbiddenException(
        `Bài đang ở trạng thái "${POST_STATUS_NAMES[post.status]}": chỉ Ban giám hiệu hoặc biên tập viên sửa được. Tác giả nhờ người duyệt sửa, hoặc gỡ bài rồi khôi phục để sửa.`,
      );
    }
    const to = this.authorize(user, post, action);

    const title = input.title !== undefined ? stripHtml(input.title) : post.title;
    const prepared = await this.prepareDraft(user, { ...input, title }, post, opts.extraMedia);
    const data: Prisma.PostUncheckedUpdateManyInput = {};
    if (title !== post.title) data.title = title;
    if (input.summary !== undefined) {
      const summary = input.summary ? stripHtml(input.summary) : null;
      if (summary !== post.summary) data.summary = summary;
    }
    if (prepared.content !== undefined && prepared.content !== post.content) data.content = prepared.content;
    if (prepared.thumbnailMediaId !== undefined && prepared.thumbnailMediaId !== post.thumbnailMediaId) {
      data.thumbnailMediaId = prepared.thumbnailMediaId;
    }
    if (input.thumbnailCaption !== undefined) {
      const caption = cleanCaption(input.thumbnailCaption);
      if (caption !== post.thumbnailCaption) data.thumbnailCaption = caption;
    }
    if (input.categoryId !== undefined) {
      const categoryId = await this.categoryIdOrThrow(input.categoryId);
      if (categoryId !== post.categoryId) data.categoryId = categoryId;
    }
    const attachments =
      prepared.attachments !== undefined && !sameAttachments(prepared.attachments, post.attachments)
        ? prepared.attachments
        : undefined;
    const changed = [...Object.keys(data), ...(attachments ? ['attachments'] : [])];
    if (changed.length === 0 && to === post.status) return { post: toPostDto(this.storage, post, user), changed };
    // Mỗi lần nội dung đổi thì thêm một phiên bản (đổi chuyên mục thôi thì không).
    const contentChanged = changed.some((f) => f !== 'categoryId');
    if (action === 'revise' && post.status === 'PUBLISHED' && contentChanged) data.revisedAt = new Date();

    // Bài bị từ chối sửa xong về nháp: lý do từ chối chỉ đi cùng trạng thái REJECTED.
    const status = { status: to, ...(to === 'REJECTED' ? {} : { rejectReason: null }) };
    const updated = await this.apply(post, { ...data, ...status }, attachments, contentChanged ? { editorId: BigInt(user.id), note: opts.note ?? null } : undefined);
    await this.record(user, action === 'revise' ? 'revise' : 'update', updated, meta, {
      fields: changed,
      status: action === 'revise' ? post.status : undefined,
      ...(attachments ? { attachments: attachments.length } : {}),
    });
    if (action === 'revise') {
      // Bài đã đăng sửa xong: trang công khai làm mới ngay; tác giả được báo (kênh web, không kèm nội dung).
      if (post.status === 'PUBLISHED') await this.revalidate.revalidate('posts');
      if (post.authorId.toString() !== user.id) {
        await this.notifications.notify(
          [{ userId: post.authorId, title: 'Bài viết đã được chỉnh sửa', body: `Bài "${updated.title}" đã được ${user.fullName} chỉnh sửa.` }],
          'web',
        );
      }
    }
    return { post: toPostDto(this.storage, updated, user), changed };
  }

  // ── Phiên bản (bước 36) ─────────────────────────────────────────────────────────────────────

  // Tác giả, người duyệt (post:approve) hoặc người có post:edit:any xem được phiên bản của bài.
  async revisions(user: AuthUser, id: string): Promise<PostRevisionDto[]> {
    const post = await this.revisionAccess(user, id);
    const rows = await this.prisma.postRevision.findMany({
      where: { postId: post.id },
      include: { editor: { select: { fullName: true } } },
      orderBy: { version: 'desc' },
    });
    return rows.map((r, i) => ({
      version: r.version,
      title: r.title,
      editorName: r.editor.fullName,
      note: r.note,
      createdAt: r.createdAt.toISOString(),
      current: i === 0,
    }));
  }

  async compareRevisions(user: AuthUser, id: string, from: number, to: number): Promise<PostRevisionDiffDto> {
    const post = await this.revisionAccess(user, id);
    const [a, b] = await Promise.all([this.revisionOrThrow(post.id, from), this.revisionOrThrow(post.id, to)]);
    return {
      from,
      to,
      title: { from: a.title, to: b.title },
      summary: { from: a.summary, to: b.summary },
      thumbnailChanged: a.thumbnailMediaId !== b.thumbnailMediaId || a.thumbnailCaption !== b.thumbnailCaption,
      attachmentsChanged: JSON.stringify(attachmentsOf(a)) !== JSON.stringify(attachmentsOf(b)),
      blocks: diffBlocks(a.content, b.content),
    };
  }

  // Khôi phục: tạo phiên bản mới bằng nội dung bản cũ, qua đúng đường sửa (quyền như sửa: nháp/bị từ chối thì tác giả,
  // chờ duyệt/hẹn giờ/đã đăng thì post:edit:any). Media của bản cũ đã bị xoá thì báo rõ, không âm thầm bỏ.
  async restoreRevision(user: AuthUser, id: string, version: number, meta: ActionMeta = {}): Promise<PostDto> {
    const post = await this.revisionAccess(user, id);
    const rev = await this.revisionOrThrow(post.id, version);
    const data = attachmentsOf(rev);
    const ids = revisionMediaIds(rev.content, data);
    const alive = new Set(
      (await this.prisma.media.findMany({ where: { id: { in: ids.map((x) => BigInt(x)) }, status: 'READY' }, select: { id: true } })).map((m) =>
        m.id.toString(),
      ),
    );
    const lost: string[] = [];
    const lostInContent = revisionMediaIds(rev.content, []).filter((x) => !alive.has(x));
    if (lostInContent.length) lostInContent.forEach((x) => lost.push(`ảnh/video #${x} trong nội dung`));
    for (const a of data) if (!alive.has(a.mediaId)) lost.push(`tệp đính kèm "${a.name}"`);
    if (lost.length) throw new BadRequestException(`Không khôi phục được bản ${version}: media đã bị xoá (${lost.join('; ')})`);

    // Media đã từng có trong các phiên bản của bài được dùng lại (dù do người khác tải lên).
    const all = await this.prisma.postRevision.findMany({ where: { postId: post.id }, select: { content: true, attachments: REVISION_ATTACHMENTS } });
    const extra = new Set(all.flatMap((r) => revisionMediaIds(r.content, attachmentsOf(r))));
    const thumbnailMediaId = rev.thumbnailMediaId?.toString() ?? null;
    if (thumbnailMediaId) extra.add(thumbnailMediaId);
    const { post: restored } = await this.updateDraft(
      user,
      id,
      {
        title: rev.title,
        summary: rev.summary,
        content: rev.content,
        thumbnailMediaId,
        thumbnailCaption: rev.thumbnailCaption,
        attachments: data.map((a) => ({ mediaId: a.mediaId, name: a.name })),
      },
      meta,
      { allowRevise: true, note: `Khôi phục bản ${version}`, extraMedia: extra },
    );
    return restored;
  }

  private async revisionAccess(user: AuthUser, id: string): Promise<PostRow> {
    assertPermission(user, 'post:create');
    const post = await this.findOrThrow(id);
    if (post.authorId.toString() !== user.id && !can(user, 'post:approve') && !can(user, 'post:edit:any')) {
      throw new ForbiddenException('Bạn không có quyền xem phiên bản của bài viết này');
    }
    return post;
  }

  private async revisionOrThrow(postId: bigint, version: number) {
    const rev = await this.prisma.postRevision.findUnique({ where: { postId_version: { postId, version } }, include: { attachments: REVISION_ATTACHMENTS } });
    if (!rev) throw new NotFoundException(`Không có phiên bản ${version}`);
    return rev;
  }

  // Các thao tác chuyển trạng thái: gửi duyệt, duyệt, từ chối, dời lịch, đăng ngay,
  // hủy lịch, gỡ, khôi phục.
  async transition(
    user: AuthUser,
    id: string,
    action: Exclude<PostAction, 'edit' | 'revise' | 'delete'>,
    input: ActionInput = {},
    meta: ActionMeta = {},
  ): Promise<PostDto> {
    this.assertActionPermission(user, action);
    const post = await this.findOrThrow(id);
    const to = this.authorize(user, post, action, input);
    const now = new Date();
    const userId = BigInt(user.id);

    let data: Prisma.PostUncheckedUpdateManyInput;
    switch (action) {
      case 'submit':
        if (isBlankContent(post.content)) {
          throw new BadRequestException('Nội dung bài viết đang trống');
        }
        data = { rejectReason: null };
        break;
      case 'approve':
        data = {
          reviewerId: userId,
          rejectReason: null,
          publishAt: input.publishAt ?? null,
          publishedAt: to === 'PUBLISHED' ? now : null,
        };
        break;
      case 'reject':
        data = { reviewerId: userId, rejectReason: input.reason };
        break;
      case 'reschedule':
        data = { publishAt: input.publishAt };
        break;
      case 'publish':
        data = { reviewerId: userId, publishAt: null, publishedAt: now };
        break;
      case 'cancel_schedule':
        data = { publishAt: null };
        break;
      case 'unpublish':
        data = {};
        break;
      case 'restore':
        data = { publishAt: null, publishedAt: null, rejectReason: null };
        break;
    }

    const updated = await this.apply(post, { ...data, status: to });
    await this.record(user, action, updated, meta, {
      from: post.status,
      to,
      publishAt: input.publishAt?.toISOString(),
      reason: input.reason,
    });
    // Mọi đường gửi duyệt (web, AI Agent) đi qua đây: báo người duyệt (nền), báo tác giả khi bài được duyệt/từ chối.
    if (action === 'submit') this.emitSubmitted(updated.id.toString());
    if (action === 'unpublish') await this.emitRemoved(updated.id, 'unpublish');
    if (action === 'approve' || action === 'reject') await this.notifyAuthorOfReview(user, updated, action);
    // A05: job đăng bài theo lịch. Hẹn giờ/dời lịch thì tạo (hoặc thay) job; hủy lịch hoặc đăng ngay thì gỡ job cũ.
    if (to === 'SCHEDULED' && updated.publishAt) {
      await this.queue.schedulePublish(updated.id.toString(), updated.publishAt);
    } else if (post.status === 'SCHEDULED') {
      await this.queue.cancelPublish(updated.id.toString());
    }
    // Bài vừa hiện hoặc biến mất khỏi trang công khai: báo web làm mới cache.
    if (to === 'PUBLISHED' || post.status === 'PUBLISHED') {
      await this.revalidate.revalidate('posts');
    }
    return toPostDto(this.storage, updated, user);
  }

  private emitSubmitted(postId: string): void {
    for (const listener of this.submittedListeners) {
      listener(postId).catch((err) => this.logger.error(`Không báo được người duyệt bài ${postId}: ${String(err)}`));
    }
  }

  // Tác giả nhận thông báo (hộp thông báo → Telegram) khi bài của mình được duyệt hoặc bị từ chối bởi người khác.
  private async notifyAuthorOfReview(user: AuthUser, post: PostRow, action: 'approve' | 'reject'): Promise<void> {
    if (post.authorId.toString() === user.id) return;
    try {
      const at = post.publishAt?.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour12: false });
      const entry =
        action === 'reject'
          ? { title: 'Bài viết bị từ chối', body: `Bài "${post.title}" bị từ chối.\nLý do: ${post.rejectReason ?? '(không có)'}` }
          : {
              title: 'Bài viết đã được duyệt',
              body:
                post.status === 'PUBLISHED'
                  ? `Bài "${post.title}" đã được duyệt và đăng lên website.`
                  : `Bài "${post.title}" đã được duyệt, hẹn đăng lúc ${at}.`,
            };
      // Bước 43: loại `post_review` (email nếu tác giả chưa liên kết Telegram); mốc theo kết quả + lần gửi duyệt.
      await this.notifications.notify([{ userId: post.authorId, ...entry }], 'telegram', {
        category: 'post_review',
        ref: { type: 'post', id: post.id },
        mark: contentMark(entry.title, entry.body, new Date().toISOString().slice(0, 16)),
      });
    } catch (err) {
      this.logger.error(`Không báo được tác giả bài ${post.id}: ${String(err)}`);
    }
  }

  // A08: kiểm tra trước (quyền, luật chuyển trạng thái) mà chưa thay đổi gì; dùng khi agent đề xuất thao tác
  // chờ xác nhận. Ném lỗi giống transition() nếu thao tác không hợp lệ.
  async previewTransition(
    user: AuthUser,
    id: string,
    action: Exclude<PostAction, 'edit' | 'revise' | 'delete'>,
    input: ActionInput = {},
  ): Promise<{ id: string; title: string; status: PostStatus; to: PostStatus }> {
    this.assertActionPermission(user, action);
    const post = await this.findOrThrow(id);
    const to = this.authorize(user, post, action, input);
    return { id: post.id.toString(), title: post.title, status: post.status, to };
  }

  // A07: bài nháp ở chuyên mục Thông báo (slug thong-bao), do agent tạo.
  async createAnnouncement(
    user: AuthUser,
    input: { title: string; summary?: string; content: string },
    meta: ActionMeta = {},
  ): Promise<PostDto> {
    assertPermission(user, 'post:create');
    const category = await this.prisma.category.findUnique({ where: { slug: 'thong-bao' } });
    if (!category) throw new BadRequestException('Chưa có chuyên mục Thông báo');
    return this.createDraft(user, { ...input, categoryId: category.id.toString() }, meta);
  }

  // A05: đăng bài hẹn giờ khi đến hạn (do bộ lập lịch gọi). An toàn khi gọi lại: chỉ đăng nếu bài vẫn
  // SCHEDULED và đã đến giờ, nhờ cập nhật có điều kiện theo trạng thái.
  //   skipped = bài đã hủy/dời lịch/đã đăng; early = chưa đến giờ (lịch đã dời, job cũ thừa).
  async publishScheduled(
    postId: string,
    now = new Date(),
  ): Promise<'published' | 'skipped' | 'early'> {
    const post = await this.prisma.post.findUnique({
      where: { id: parseId(postId) },
    });
    if (post?.status !== 'SCHEDULED') return 'skipped';
    // Cho phép lệch 1 giây của đồng hồ giữa Redis và máy chủ.
    if (post.publishAt && post.publishAt.getTime() > now.getTime() + 1000) {
      return 'early';
    }
    const { count } = await this.prisma.post.updateMany({
      where: { id: post.id, status: 'SCHEDULED' },
      data: { status: 'PUBLISHED', publishedAt: now, publishAt: null },
    });
    if (count === 0) return 'skipped';

    await this.audit.record({
      userId: null,
      channel: 'scheduler',
      action: 'post.publish',
      targetType: 'post',
      targetId: post.id.toString(),
      params: { auto: true, scheduledFor: post.publishAt?.toISOString() },
      ok: true,
    });
    // Báo tác giả và người duyệt (ghi hộp thông báo; bot Telegram gửi cho người đã liên kết).
    const recipients = new Set([post.authorId, post.reviewerId].filter((id): id is bigint => id !== null));
    await this.notifications.notify(
      [...recipients].map((userId) => ({
        userId,
        title: 'Đã đăng bài',
        body: `Bài "${post.title}" đã được tự động đăng theo lịch.`,
      })),
    );
    await this.revalidate.revalidate('posts');
    return 'published';
  }

  // Id các bài SCHEDULED đã quá giờ đăng mà chưa đăng (quét bù khi khởi động và mỗi phút).
  async findDueScheduledIds(now = new Date()): Promise<string[]> {
    const posts = await this.prisma.post.findMany({
      where: { status: 'SCHEDULED', publishAt: { lte: now } },
      select: { id: true },
      orderBy: { publishAt: 'asc' },
      take: 200,
    });
    return posts.map((p) => p.id.toString());
  }

  // Các bài SCHEDULED còn ở tương lai kèm giờ đăng, để dựng lại job nếu Redis bị mất dữ liệu.
  async findUpcomingScheduled(now = new Date()): Promise<{ id: string; publishAt: Date }[]> {
    const posts = await this.prisma.post.findMany({
      where: { status: 'SCHEDULED', publishAt: { gt: now } },
      select: { id: true, publishAt: true },
      take: 1000,
    });
    return posts.map((p) => ({ id: p.id.toString(), publishAt: p.publishAt! }));
  }

  // Xóa nháp (tác giả) hoặc xóa vĩnh viễn bài đã gỡ (post:delete, chỉ BGH).
  async remove(
    user: AuthUser,
    id: string,
    meta: ActionMeta = {},
  ): Promise<void> {
    this.assertActionPermission(user, 'delete');
    const post = await this.findOrThrow(id);
    this.authorize(user, post, 'delete');
    await this.emitRemoved(post.id, 'delete');
    const { count } = await withHistoryPurge(this.prisma, (tx) => tx.post.deleteMany({ where: { id: post.id, status: post.status } }));
    if (count === 0) throw staleError();
    await this.record(user, 'delete', post, meta, {
      title: post.title,
      status: post.status,
    });
  }

  // Quyền của thao tác kiểm tra trước khi đọc bài: người không có quyền luôn nhận 403, không dò được id bài nào tồn tại.
  // Xoá: cần post:create (xoá nháp của mình) hoặc post:delete (xoá vĩnh viễn bài đã gỡ); trạng thái cụ thể xét ở actorMay.
  private assertActionPermission(user: AuthUser, action: PostAction): void {
    if (action === 'delete') {
      if (!Object.values(DELETE_PERMISSION).some((p) => can(user, p))) {
        throw new ForbiddenException('Bạn không có quyền xoá bài viết');
      }
      return;
    }
    for (const permission of POST_RULES[action].permissions) assertPermission(user, permission);
  }

  // Kiểm tra quyền rồi luật chuyển trạng thái; trả về trạng thái mới.
  private authorize(
    user: AuthUser,
    post: PostRow,
    action: PostAction,
    input: ActionInput = {},
  ): PostStatus {
    const rule = POST_RULES[action];
    for (const permission of rule.permissions) {
      assertPermission(user, permission);
    }
    const ref = { status: post.status, authorId: post.authorId.toString() };
    // Sai trạng thái thì để nextStatus báo lỗi cụ thể bên dưới (400), không trả 403 gây hiểu nhầm.
    if (rule.from.includes(post.status) && !actorMay(action, ref, user)) {
      throw new ForbiddenException(
        action === 'delete' && post.status !== 'DRAFT'
          ? DELETE_FORBIDDEN
          : 'Bạn không có quyền thao tác với bài viết này (chỉ tác giả được sửa/gửi duyệt/xóa nháp)',
      );
    }
    try {
      return nextStatus(action, post.status, input);
    } catch (err) {
      if (err instanceof PostTransitionError) {
        throw new BadRequestException(err.message);
      }
      throw err;
    }
  }

  // Cập nhật có điều kiện theo trạng thái đã đọc: hai người thao tác cùng lúc thì chỉ một người thành công.
  // `attachments` có giá trị thì thay toàn bộ danh sách tệp đính kèm trong cùng giao dịch.
  // `revision` có giá trị thì thêm một phiên bản (nội dung sau khi sửa) trong cùng giao dịch.
  private async apply(
    post: PostRow,
    data: Prisma.PostUncheckedUpdateManyInput,
    attachments?: PreparedAttachment[],
    revision?: { editorId: bigint; note: string | null },
  ): Promise<PostRow> {
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.post.updateMany({
        where: { id: post.id, status: post.status },
        data,
      });
      if (count === 0) throw staleError();
      if (attachments) {
        await tx.postAttachment.deleteMany({ where: { postId: post.id } });
        await writeAttachments(tx, post.id, attachments);
      }
      const row = await tx.post.findUniqueOrThrow({
        where: { id: post.id },
        include: WITH_RELATIONS,
      });
      if (revision) await addRevision(tx, row, revision.editorId, revision.note);
      return row;
    });
  }

  private async findOrThrow(id: string): Promise<PostRow> {
    const post = await this.prisma.post.findUnique({
      where: { id: parseId(id) },
      include: WITH_RELATIONS,
    });
    if (!post) throw new NotFoundException('Không tìm thấy bài viết');
    return post;
  }

  // HTML từ trình soạn thảo: lọc XSS ở server trước khi lưu.
  private cleanContent(html: string): string {
    const content = sanitizeContent(html, (url) => this.storage.mediaKindOfUrl(url));
    if (isBlankContent(content)) {
      throw new BadRequestException('Nội dung bài viết đang trống');
    }
    return content;
  }

  // Ảnh đại diện phải là ảnh đã tải lên và hoàn tất kiểm tra (bản ghi media READY), không nhận địa chỉ tùy ý.
  private async thumbnailOrThrow(url: string | null | undefined): Promise<bigint | null> {
    if (!url) return null;
    const storageKey = this.storage.keyFromUrl(url);
    const media = storageKey
      ? await this.prisma.media.findFirst({ where: { storageKey, status: 'READY', ...OF_KIND.IMAGE }, select: { id: true } })
      : null;
    if (!media) throw new BadRequestException('Ảnh đại diện phải là ảnh đã tải lên');
    return media.id;
  }

  private async categoryIdOrThrow(
    categoryId: string | null | undefined,
  ): Promise<bigint | null> {
    if (!categoryId) return null;
    const category = await this.prisma.category.findUnique({
      where: { id: parseId(categoryId) },
    });
    if (!category) throw new BadRequestException('Chuyên mục không tồn tại');
    return category.id;
  }

  // posts.slug là UNIQUE: trùng tiêu đề thì thêm hậu tố -2, -3...
  private async uniqueSlug(title: string): Promise<string> {
    const base = slugify(title) || 'bai-viet';
    let slug = base;
    for (let i = 2; await this.prisma.post.count({ where: { slug } }); i++) {
      slug = `${base}-${i}`;
    }
    return slug;
  }

  private record(
    user: AuthUser,
    action: string,
    post: { id: bigint },
    meta: ActionMeta,
    params: Record<string, unknown>,
  ): Promise<void> {
    return this.audit.record({
      userId: user.id,
      channel: meta.channel ?? 'web',
      action: `post.${action}`,
      targetType: 'post',
      targetId: post.id.toString(),
      params,
      ok: true,
      ip: meta.ip,
    });
  }
}

const staleError = () =>
  new ConflictException(
    'Bài viết vừa được người khác thay đổi, hãy tải lại trang',
  );

const cleanCaption = (caption: string | null | undefined): string | null => {
  const text = caption ? stripHtml(caption).replace(/\s+/g, ' ').trim().slice(0, 300) : '';
  return text || null;
};

const sameAttachments = (next: PreparedAttachment[], current: PostRow['attachments']): boolean =>
  next.length === current.length &&
  next.every((a, i) => a.mediaId === current[i].mediaId && a.displayName === current[i].displayName);

const REVISION_ATTACHMENTS = { select: { mediaId: true, displayName: true }, orderBy: { sortOrder: 'asc' } } as const;
const attachmentsOf = (rev: { attachments: { mediaId: bigint; displayName: string }[] }) =>
  rev.attachments.map((a) => ({ mediaId: a.mediaId.toString(), name: a.displayName }));

// Thêm phiên bản kế tiếp của bài (chỉ thêm; trigger CSDL chặn sửa).
async function addRevision(tx: Prisma.TransactionClient, post: PostRow, editorId: bigint, note: string | null): Promise<void> {
  const last = await tx.postRevision.findFirst({ where: { postId: post.id }, orderBy: { version: 'desc' }, select: { version: true } });
  await tx.postRevision.create({
    data: {
      postId: post.id,
      version: (last?.version ?? 0) + 1,
      title: post.title,
      summary: post.summary,
      content: post.content,
      thumbnailMediaId: post.thumbnailMediaId,
      thumbnailCaption: post.thumbnailCaption,
      attachments: { create: post.attachments.map((a) => ({ mediaId: a.mediaId, displayName: a.displayName, sortOrder: a.sortOrder })) },
      editorId,
      note: note?.trim().slice(0, 300) || null,
    },
  });
}

function writeAttachments(tx: Prisma.TransactionClient, postId: bigint, items: PreparedAttachment[]) {
  if (items.length === 0) return Promise.resolve();
  return tx.postAttachment.createMany({
    data: items.map((a, i) => ({ postId, mediaId: a.mediaId, displayName: a.displayName, sortOrder: i })),
  });
}

// `viewer` có mặt thì tính sẵn các thao tác được phép; trang công khai không có.
function toPostDto(storage: StorageService, post: PostRow, viewer?: AuthUser): PostDto {
  const authorId = post.authorId.toString();
  return {
    id: post.id.toString(),
    title: post.title,
    slug: post.slug,
    summary: post.summary,
    content: post.content,
    status: post.status,
    authorId,
    authorName: post.author.fullName,
    reviewerId: viewer ? (post.reviewerId?.toString() ?? null) : null,
    categoryId: post.categoryId?.toString() ?? null,
    categoryName: post.category?.name ?? null,
    thumbnailUrl: mediaUrl(storage, post.thumbnail),
    thumbnailCaption: post.thumbnailCaption,
    rejectReason: viewer ? post.rejectReason : null,
    source: post.source,
    attachments: post.attachments.map((a) => ({
      mediaId: a.mediaId.toString(),
      name: a.displayName,
      mimeType: a.media.mimeType,
      size: Number(a.media.size),
    })),
    publishAt: post.publishAt?.toISOString() ?? null,
    publishedAt: post.publishedAt?.toISOString() ?? null,
    revisedAt: post.revisedAt?.toISOString() ?? null,
    createdAt: post.createdAt.toISOString(),
    actions: viewer ? allowedActions({ status: post.status, authorId }, viewer) : [],
  };
}
