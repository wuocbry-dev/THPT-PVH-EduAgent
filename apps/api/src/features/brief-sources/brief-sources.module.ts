import { Global, Module } from '@nestjs/common';
import { BriefSourcesService } from './brief-sources.service.js';

@Global()
@Module({
  providers: [BriefSourcesService],
  exports: [BriefSourcesService],
})
export class BriefSourcesModule {}
