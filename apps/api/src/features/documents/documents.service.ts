import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AGENT_DOCUMENTS_PER_CHAT, type AgentDocument, type MediaDto } from '@pvh/shared';
import { assertPermission } from '../../common/guards/permission.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { canReadText, readDocumentText, type DocumentText } from '../../common/utils/document-text.js';
import type { PrivateFile } from '../../generated/prisma/client.js';
import type { AuditChannel } from '../audit-log/audit-log.service.js';
import { MediaService } from '../media/media.service.js';
import { PrivateFilesService } from '../private-files/private-files.service.js';

const NAME_MAX = 80;
const CAPTION_MAX = 200;

export const toAgentDocument = (row: PrivateFile, caption?: string): AgentDocument => ({
  fileId: row.id.toString(),
  name: row.filename.slice(0, NAME_MAX),
  size: Number(row.size),
  mimeType: row.mimeType,
  ...(caption ? { caption: caption.slice(0, CAPTION_MAX) } : {}),
});

// Bước 39 – tài liệu (PDF/DOCX/XLSX/PPTX) gửi cho Trợ lý AI. Tệp nằm ở KHO RIÊNG TƯ (mục đích AGENT_SOURCE, tự xoá sau
// 7 ngày); agent chỉ đọc được tài liệu gửi kèm đúng cuộc trò chuyện đó (AgentContext.documents), tối đa 3 mỗi lượt.
// Tệp gốc chỉ được chép sang kho công khai (thành tệp đính kèm của bài) khi người dùng nói rõ muốn đính kèm.
@Injectable()
export class DocumentsService {
  constructor(
    private readonly files: PrivateFilesService,
    private readonly media: MediaService,
  ) {}

  // Bot Telegram: lưu tài liệu vừa tải về vào kho riêng tư (kiểm loại thật, hạn mức tải lên).
  async saveFromChat(user: AuthUser, buffer: Buffer, filename: string, caption?: string): Promise<AgentDocument> {
    const row = await this.files.createFromBuffer(user, buffer, filename, 'AGENT_SOURCE');
    return toAgentDocument(row, caption);
  }

  // Web: tài liệu gửi kèm lượt chat (đã tải lên qua /private-files với mục đích AGENT_SOURCE).
  async forChat(user: AuthUser, ids: string[]): Promise<AgentDocument[]> {
    if (ids.length > AGENT_DOCUMENTS_PER_CHAT) throw new BadRequestException(`Mỗi lượt gửi tối đa ${AGENT_DOCUMENTS_PER_CHAT} tài liệu`);
    return (await this.files.ownedSources(user, ids)).map((r) => toAgentDocument(r));
  }

  // Đọc chữ của một tài liệu trong cuộc trò chuyện. Tệp không thuộc cuộc trò chuyện này → 404 (không đọc tệp khác).
  async readText(user: AuthUser, documents: AgentDocument[] | undefined, fileId: string): Promise<{ doc: AgentDocument; text: DocumentText }> {
    const doc = this.inChat(documents, fileId);
    if (!canReadText(doc.mimeType)) throw new BadRequestException('Chỉ đọc được chữ trong tệp PDF và Word (.docx); tệp Excel/PowerPoint chỉ đính kèm được');
    const [row] = await this.files.ownedSources(user, [fileId]);
    return { doc, text: await readDocumentText(await this.files.readBuffer(row), row.mimeType) };
  }

  // Chép tài liệu sang kho công khai thành media (tệp đính kèm của bài). Chỉ khi người dùng yêu cầu đính kèm.
  async copyToMedia(user: AuthUser, documents: AgentDocument[] | undefined, fileId: string, channel: AuditChannel): Promise<MediaDto> {
    assertPermission(user, 'post:create');
    this.inChat(documents, fileId);
    const [row] = await this.files.ownedSources(user, [fileId]);
    return this.media.createFromBuffer(user, await this.files.readBuffer(row), { channel });
  }

  private inChat(documents: AgentDocument[] | undefined, fileId: string): AgentDocument {
    const doc = documents?.find((d) => d.fileId === fileId);
    if (!doc) throw new NotFoundException('Tài liệu này không được gửi kèm trong cuộc trò chuyện hiện tại');
    return doc;
  }
}
