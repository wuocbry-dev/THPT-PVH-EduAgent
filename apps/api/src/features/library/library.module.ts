import { Module } from '@nestjs/common';
import { MediaModule } from '../media/media.module.js';
import { SettingsModule } from '../settings/settings.module.js';
import { LibraryHideService } from './library-hide.service.js';
import { LibraryIndexService } from './library-index.service.js';
import { LibraryItemsService } from './library-items.service.js';
import { LibraryAgentTools } from './library.agent-tools.js';
import { LibraryController, PublicLibraryController } from './library.controller.js';
import { LibraryService } from './library.service.js';

// Thư viện số (bước 21): file tài liệu trong kho riêng tư (PrivateStorageService), ảnh bìa qua media (kho công khai).
@Module({
  imports: [MediaModule, SettingsModule],
  controllers: [PublicLibraryController, LibraryController],
  providers: [LibraryService, LibraryItemsService, LibraryIndexService, LibraryHideService, LibraryAgentTools],
  // Bước 44: trợ lý tìm tài liệu (features/library-scout) tạo tài liệu qua LibraryItemsService và tự ẩn qua LibraryHideService.
  exports: [LibraryService, LibraryItemsService, LibraryIndexService, LibraryHideService, LibraryAgentTools],
})
export class LibraryModule {}
