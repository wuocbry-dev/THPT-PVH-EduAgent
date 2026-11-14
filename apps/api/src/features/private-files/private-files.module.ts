import { Module } from '@nestjs/common';
import { PrivateFilesController } from './private-files.controller.js';
import { PrivateFilesService } from './private-files.service.js';

// Bước 37: tệp nghiệp vụ (bài nộp của việc, tệp/ảnh của thông báo) trong kho riêng tư.
@Module({
  controllers: [PrivateFilesController],
  providers: [PrivateFilesService],
  exports: [PrivateFilesService],
})
export class PrivateFilesModule {}
