import { Module } from '@nestjs/common';
import { AgentModule } from '../agent/agent.module.js';
import { LibraryModule } from '../library/library.module.js';
import { MediaModule } from '../media/media.module.js';
import { PrivateFilesModule } from '../private-files/private-files.module.js';
import { SettingsModule } from '../settings/settings.module.js';
import { LibraryCandidatesService } from './library-candidates.service.js';
import { LibraryScoutController } from './library-scout.controller.js';
import { LibraryScoutService } from './library-scout.service.js';
import { LibraryScoutTools } from './library-scout.tools.js';
import { LibrarySourcesService } from './library-sources.service.js';
import { LibraryWatchService } from './library-watch.service.js';
import { ScoutFetchService } from './scout-fetch.service.js';
import { ScoutProposalsService } from './scout-proposals.service.js';
import { ScoutRequestsService } from './scout-requests.service.js';
import { ScoutRunsService } from './scout-runs.service.js';

// Bước 44 – trợ lý tìm tài liệu cho Thư viện số. Nơi DUY NHẤT trong dự án ra Internet (safe-fetch.ts, WebSearch);
// AgentModule không import module này nên Trợ lý AI nhân sự, Hỏi bài, Hỏi nhà trường không gọi được tool của scout.
@Module({
  imports: [AgentModule, LibraryModule, MediaModule, PrivateFilesModule, SettingsModule],
  controllers: [LibraryScoutController],
  providers: [
    LibrarySourcesService,
    ScoutFetchService,
    ScoutProposalsService,
    LibraryCandidatesService,
    LibraryScoutTools,
    LibraryWatchService,
    ScoutRunsService,
    LibraryScoutService,
    ScoutRequestsService,
  ],
  exports: [LibraryScoutService, LibraryCandidatesService, LibraryWatchService, ScoutProposalsService],
})
export class LibraryScoutModule {}
