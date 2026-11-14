import { Module } from '@nestjs/common';
import { MediaModule } from '../media/media.module.js';
import { PrivateFilesModule } from '../private-files/private-files.module.js';
import { DocumentsAgentTools } from './documents.agent-tools.js';
import { DocumentsService } from './documents.service.js';

// Bước 39 – tài liệu gửi cho Trợ lý AI (kho riêng tư, đọc chữ PDF/DOCX ở máy chủ).
@Module({
  imports: [PrivateFilesModule, MediaModule],
  providers: [DocumentsService, DocumentsAgentTools],
  exports: [DocumentsService, DocumentsAgentTools],
})
export class DocumentsModule {}
