import {
  Body,
  Controller,
  DefaultValuePipe,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import {
  addAssigneesSchema,
  commentSchema,
  createTaskSchema,
  listTasksQuerySchema,
  setTaskStatusSchema,
  submitSchema,
  threadQuerySchema,
  updateTaskSchema,
  type AssigneeSelection,
  type CommentInput,
  type CreateTaskInput,
  type ListTasksQuery,
  type SetTaskStatusInput,
  type SubmitInput,
  type ThreadQuery,
  type UpdateTaskInput,
} from './dto/tasks.dto.js';
import { TasksService } from './tasks.service.js';

@Controller('tasks')
export class TasksController {
  constructor(private readonly tasks: TasksService) {}

  @Get('deadlines')
  deadlines(
    @CurrentUser() user: AuthUser,
    @Query('withinHours', new DefaultValuePipe(48), ParseIntPipe)
    withinHours: number,
  ) {
    return this.tasks.listDeadlines(user, withinHours);
  }

  @Get('assignees')
  assignees(@CurrentUser() user: AuthUser) {
    return this.tasks.listAssignees(user);
  }

  @Get('assignee-groups')
  assigneeGroups(@CurrentUser() user: AuthUser) {
    return this.tasks.assigneeGroups(user);
  }

  @Get()
  list(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(listTasksQuerySchema)) query: ListTasksQuery,
  ) {
    return this.tasks.list(user, query);
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.tasks.get(user, id);
  }

  @Post()
  create(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(createTaskSchema)) body: CreateTaskInput,
    @Req() req: Request,
  ) {
    return this.tasks.create(user, body, { ip: req.ip });
  }

  @Patch(':id')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateTaskSchema)) body: UpdateTaskInput,
    @Req() req: Request,
  ) {
    return this.tasks.update(user, id, body, { ip: req.ip });
  }

  @Patch(':id/status')
  setStatus(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(setTaskStatusSchema)) body: SetTaskStatusInput,
    @Req() req: Request,
  ) {
    return this.tasks.setStatus(user, id, body.status, { ip: req.ip }, { userId: body.userId, note: body.note });
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Req() req: Request,
  ): Promise<void> {
    await this.tasks.remove(user, id, { ip: req.ip });
  }

  // ── Bước 37: người nhận, tiến độ, nhắc, trao đổi, nộp kết quả ──

  @Get(':id/progress')
  progress(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.tasks.progress(user, id);
  }

  @Post(':id/assignees')
  @HttpCode(200)
  addAssignees(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(addAssigneesSchema)) body: AssigneeSelection,
    @Req() req: Request,
  ) {
    return this.tasks.addAssignees(user, id, body, { ip: req.ip });
  }

  @Delete(':id/assignees/:userId')
  removeAssignee(@CurrentUser() user: AuthUser, @Param('id') id: string, @Param('userId') userId: string, @Req() req: Request) {
    return this.tasks.removeAssignee(user, id, userId, { ip: req.ip });
  }

  @Post(':id/remind')
  @HttpCode(200)
  remind(@CurrentUser() user: AuthUser, @Param('id') id: string, @Req() req: Request) {
    return this.tasks.remind(user, id, { ip: req.ip });
  }

  @Get(':id/thread')
  thread(@CurrentUser() user: AuthUser, @Param('id') id: string, @Query(new ZodValidationPipe(threadQuerySchema)) query: ThreadQuery) {
    return this.tasks.thread(user, id, query.userId);
  }

  @Post(':id/comments')
  comment(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(commentSchema)) body: CommentInput,
    @Req() req: Request,
  ) {
    return this.tasks.comment(user, id, body, { ip: req.ip });
  }

  @Post(':id/submissions')
  submit(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(submitSchema)) body: SubmitInput,
    @Req() req: Request,
  ) {
    return this.tasks.submit(user, id, body, { ip: req.ip });
  }

  @Post(':id/files/:fileId/access')
  @HttpCode(200)
  fileAccess(@CurrentUser() user: AuthUser, @Param('id') id: string, @Param('fileId') fileId: string, @Req() req: Request) {
    return this.tasks.fileUrl(user, id, fileId, { ip: req.ip });
  }
}
