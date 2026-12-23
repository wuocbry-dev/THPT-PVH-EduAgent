// Bước 47 – quy tắc tool của Trợ lý AI nhân sự: mỗi người chỉ được ĐƯA đúng tool mình có quyền (quyền đọc từ CSDL như mọi
// request), thứ tự cố định theo bảng, tác vụ định kỳ chỉ có tool đọc được phép, lượt chat ghi số tool được đưa, Giám sát AI
// đếm lượt tool bị từ chối theo ngày. Không gọi Claude thật: AgentService.run được thay bằng vi.spyOn.
import { tool } from '@anthropic-ai/claude-agent-sdk';
import { ForbiddenException } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test, TestingModule } from '@nestjs/testing';
import type { AgentChatResponse, AgentStatsDto } from '@pvh/shared';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/bootstrap/configure-app.js';
import type { AuthUser } from './../src/common/types/auth-user.js';
import { vnDay } from './../src/features/agent/agent-guard-rules.js';
import { AgentGuardService } from './../src/features/agent/agent-guard.service.js';
import { AGENT_TOOL_NAMES, AGENT_TOOL_RULES, allowedToolNames } from './../src/features/agent/agent-tool-rules.js';
import type { AgentContext } from './../src/features/agent/agent-tool.js';
import { AgentService, type AgentRunOptions } from './../src/features/agent/agent.service.js';
import { SettingsService } from './../src/features/settings/settings.service.js';
import { UsersService } from './../src/features/users/users.service.js';
import { PrismaService } from './../src/infrastructure/database/prisma.service.js';
import { RateLimitService } from './../src/infrastructure/rate-limit/rate-limit.service.js';
import { resetLimits } from './reset-limits.js';
import { hasLogin, newLogin } from '../src/features/users/user-emails.js';

const PASSWORD = 'Pvh@2026';
const TAG = `e47x${Date.now()}`;
type RunFn = (ctx: AgentContext, message: string, options: AgentRunOptions) => Promise<AgentChatResponse>;

describe('Quy tắc tool của Trợ lý AI (bước 47, e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let agent: AgentService;
  let guard: AgentGuardService;
  let settings: SettingsService;
  let users: UsersService;
  let started: Date;
  const ids: Record<'teacher' | 'editor' | 'admin' | 'principal' | 'librarian', bigint> = {} as never;
  const email = (k: string) => `${TAG}.${k}@test.pvh.edu.vn`;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication<NestExpressApplication>({ bodyParser: false });
    configureApp(app, { accessLog: false });
    await app.init();
    await resetLimits(app, ['login']);
    prisma = app.get(PrismaService);
    agent = app.get(AgentService);
    guard = app.get(AgentGuardService);
    settings = app.get(SettingsService);
    users = app.get(UsersService);
    started = new Date(Date.now() - 1000);
    const seed = await prisma.user.findFirstOrThrow({ where: { emails: hasLogin('gv.toan@pvh.edu.vn') } });
    for (const [key, role] of [['teacher', 'TEACHER'], ['editor', 'EDITOR'], ['admin', 'ADMIN'], ['principal', 'PRINCIPAL'], ['librarian', 'LIBRARIAN']] as const) {
      const r = await prisma.role.findUniqueOrThrow({ where: { code: role } });
      const u = await prisma.user.create({
        data: { emails: newLogin(email(key)), fullName: `${TAG} ${key}`, passwordHash: seed.passwordHash, roles: { create: { roleId: r.id } } },
      });
      ids[key] = u.id;
    }
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    const limits = app.get(RateLimitService);
    const day = vnDay(new Date());
    for (const id of Object.values(ids)) {
      await limits.reset('agent-day-user', `${day}:${id}`);
      await limits.reset('agent-hour-user', id.toString());
      await limits.reset('agent-denied', id.toString());
    }
  });

  afterAll(async () => {
    try {
      const userIds = Object.values(ids);
      await prisma.auditLog.deleteMany({ where: { OR: [{ userId: { in: userIds } }, { createdAt: { gte: started }, action: { startsWith: 'agent' }, userId: null }] } });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    } finally {
      await app.close();
    }
  });

  const auth = async (key: keyof typeof ids): Promise<AuthUser> => (await users.findAuthUserById(ids[key].toString()))!;
  const ctxOf = async (key: keyof typeof ids): Promise<AgentContext> => ({ user: await auth(key), channel: 'web' });
  const namesOf = async (key: keyof typeof ids, mode: 'all' | 'readonly' = 'all') => (await agent.buildTools(await ctxOf(key), mode)).map((t) => t.name);
  // Giả lập cấu hình (không sửa system_settings thật).
  function override(values: Record<string, string>) {
    const original = settings.effective.bind(settings);
    vi.spyOn(settings, 'effective').mockImplementation(async (key) => values[key] ?? original(key));
  }
  const stubRun = (impl: RunFn) => vi.spyOn(agent as unknown as { run: RunFn }, 'run').mockImplementation(impl);

  it('buildTools theo quyền thật trong CSDL: đúng bộ tool từng vai trò, thứ tự cố định theo bảng', async () => {
    override({ 'agent.sensitive_tools': 'true' });
    for (const key of Object.keys(ids) as (keyof typeof ids)[]) {
      expect(await namesOf(key), key).toEqual(allowedToolNames(await auth(key)));
    }
    expect(await namesOf('principal')).toEqual(AGENT_TOOL_NAMES);
    const teacher = await namesOf('teacher');
    expect(teacher).toContain('create_post_with_media');
    expect(teacher).toContain('propose_plan');
    for (const n of ['approve_post', 'create_task', 'find_substitutes', 'get_system_status']) expect(teacher).not.toContain(n);
    const editor = await namesOf('editor');
    expect(editor).toContain('approve_post');
    expect(editor).not.toContain('create_task');
    const admin = await namesOf('admin');
    expect(admin).toEqual(['create_routine', 'list_occasions', 'get_system_status', 'get_timetable', 'search_library', 'get_current_page']);
    expect(await namesOf('librarian')).toEqual(['create_routine', 'list_occasions', 'get_timetable', 'search_library', 'get_current_page']);
  });

  it('lọc tool không gọi toolDenied (không tính lạm dụng); tắt agent.sensitive_tools thì bỏ nhóm xác nhận 2 bước', async () => {
    const denied = vi.spyOn(guard, 'toolDenied');
    override({ 'agent.sensitive_tools': 'false' });
    const bgh = await namesOf('principal');
    for (const n of AGENT_TOOL_NAMES.filter((x) => AGENT_TOOL_RULES[x].confirm)) expect(bgh).not.toContain(n);
    expect(bgh).toContain('create_task');
    await namesOf('teacher');
    expect(denied).not.toHaveBeenCalled();
  });

  it('tác vụ định kỳ của giáo viên chỉ có tool đọc mà giáo viên được phép', async () => {
    const names = await namesOf('teacher', 'readonly');
    const expected = allowedToolNames(await auth('teacher')).filter((n) => AGENT_TOOL_RULES[n].mode === 'read');
    expect(names).toEqual(expected);
    expect(names).toContain('check_deadlines');
    for (const n of ['task_progress', 'list_assignees', 'find_substitutes', 'get_system_status', 'create_routine', 'propose_plan']) expect(names).not.toContain(n);
  });

  it('lượt chat ghi số tool được đưa (không có tên) vào audit agent.chat; prompt có khối "bạn giúp được gì" đúng vai trò', async () => {
    override({ 'agent.enabled': 'true', 'agent.sensitive_tools': 'true' });
    let offered = 0;
    stubRun(async (ctx) => {
      offered = (await agent.buildTools(ctx)).length;
      return { reply: 'ok', numTurns: 1, costUsd: 0, pendingActions: [], usedMediaIds: [] };
    });
    await agent.chat(await ctxOf('teacher'), `${TAG} xin chào`);
    expect(offered).toBe(allowedToolNames(await auth('teacher')).length);
    const row = await prisma.auditLog.findFirstOrThrow({ where: { userId: ids.teacher, action: 'agent.chat' }, orderBy: { id: 'desc' } });
    expect(row.payload).toMatchObject({ ok: true, params: { toolsOffered: offered } });
    expect(JSON.stringify(row.payload)).not.toContain('approve_post');
  });

  it('tool bị từ chối vì thiếu quyền: audit đánh dấu meta.denied, Giám sát AI đếm theo ngày (chỉ số lượng)', async () => {
    const ctx = await ctxOf('teacher');
    const forbidden = tool('thu_tu_choi', 'thử', {}, async () => {
      throw new ForbiddenException('Bạn không có quyền làm việc này');
    });
    const denied = vi.spyOn(guard, 'toolDenied');
    const [wrapped] = (await agent.buildTools(ctx, 'none', [forbidden])).filter((t) => t.name === 'thu_tu_choi');
    expect((await wrapped.handler({}, {})).isError).toBe(true);
    expect(denied).toHaveBeenCalledTimes(1);
    const row = await prisma.auditLog.findFirstOrThrow({ where: { userId: ids.teacher, action: 'agent:thu_tu_choi' } });
    expect(row.payload).toMatchObject({ ok: false, meta: { denied: true } });

    const http = request.agent(app.getHttpServer());
    await http.post('/auth/login').send({ email: email('admin'), password: PASSWORD }).expect(200);
    const stats = (await http.get('/monitoring/agent?days=7').expect(200)).body as AgentStatsDto;
    expect(stats.days).toHaveLength(7);
    const today = stats.days.at(-1)!;
    expect(today.day).toBe(vnDay(new Date()));
    expect(today.denied).toBeGreaterThanOrEqual(1);
    expect(stats.tools.find((t) => t.tool === 'thu_tu_choi')).toMatchObject({ calls: 1, denied: 1 });
  });
});
