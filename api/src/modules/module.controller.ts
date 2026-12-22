import { BadRequestException, Body, Controller, ForbiddenException, Get, Header, HttpCode, HttpException, Inject, Injectable, Param, Patch, Post, Req, StreamableFile, UploadedFile, UseGuards, UseInterceptors, type CallHandler, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { finalize } from 'rxjs';
import { GOOGLE_BROWSER_POLICY, type createGoogleBrowserPolicy } from '../auth/google-browser-policy';
import { ConfiguredVerifiedRequestGuard } from '../auth/google-auth.providers';
import { RoleGuard, Roles } from '../auth/role.guard';
import type { AuthenticatedIdentity } from '../auth/verified-request.guard';
import { ModuleService } from './module-service';

const { memoryStorage } = require('multer') as { memoryStorage: () => unknown };
const DOCX_LIMIT = 16 * 1024 * 1024;
type Upload = { buffer: Buffer };
type Request = { verifiedIdentity?: AuthenticatedIdentity; headers?: { origin?: string }; file?: Upload };

@Injectable()
export class ModuleOriginGuard implements CanActivate {
  constructor(@Inject(GOOGLE_BROWSER_POLICY) private readonly policy: ReturnType<typeof createGoogleBrowserPolicy>) {}
  canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<Request>();
    if (!this.policy.isAllowedRefreshOrLogoutOrigin(request.headers?.origin)) throw new ForbiddenException('Forbidden.');
    return true;
  }
}

@Injectable()
export class ModuleDocxInterceptor extends FileInterceptor('docx', {
  storage: memoryStorage(),
  // The plan can include reviewed section text; the generator independently caps total source characters.
  limits: { fileSize: DOCX_LIMIT, files: 1, fields: 2, parts: 4, fieldNameSize: 32, fieldSize: 400 * 1024, headerPairs: 32 },
}) {
  private active = 0;
  async intercept(context: ExecutionContext, next: CallHandler) {
    if (this.active >= 2) throw new HttpException('Module upload is busy. Try again shortly.', 429);
    this.active += 1;
    const request = context.switchToHttp().getRequest<Request>();
    const cleanup = () => {
      this.active -= 1;
      request.file?.buffer.fill(0);
      delete request.file;
    };
    try { return (await super.intercept(context, next)).pipe(finalize(cleanup)); }
    catch (error) {
      cleanup();
      if (error instanceof HttpException && error.getStatus() === 413) throw new HttpException('DOCX is too large.', 413);
      throw new BadRequestException('Attach a DOCX file.');
    }
  }
}

function identity(request: Request, role?: 'teacher' | 'student') {
  const account = request.verifiedIdentity;
  if (!account || (account.role !== 'teacher' && account.role !== 'student') || (role && account.role !== role)) {
    throw new ForbiddenException('Forbidden.');
  }
  return account;
}

@UseGuards(ConfiguredVerifiedRequestGuard, RoleGuard)
@Roles('teacher', 'student')
@Controller('language-practice/modules')
export class ModuleController {
  constructor(@Inject(ModuleService) private readonly modules: ModuleService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  async list(@Req() request: Request) {
    const account = identity(request);
    return { modules: account.role === 'teacher' ? await this.modules.listOwned(account.ownerId) : await this.modules.listPublished(account.ownerId) };
  }

  @Post('inspect')
  @Roles('teacher')
  @HttpCode(200)
  @UseGuards(ModuleOriginGuard)
  @UseInterceptors(ModuleDocxInterceptor)
  @Header('Cache-Control', 'private, no-store')
  inspect(@Req() request: Request, @Body() fields: unknown, @UploadedFile() file?: Upload) {
    identity(request, 'teacher');
    if (!file || !fields || typeof fields !== 'object' || Object.keys(fields).length) throw new BadRequestException('Attach exactly one DOCX file.');
    return this.modules.inspect(file.buffer);
  }

  @Post('drafts')
  @Roles('teacher')
  @UseGuards(ModuleOriginGuard)
  @UseInterceptors(ModuleDocxInterceptor)
  @Header('Cache-Control', 'private, no-store')
  generate(@Req() request: Request, @Body() fields: unknown, @UploadedFile() file?: Upload) {
    const { ownerId } = identity(request, 'teacher');
    if (!file || !fields || typeof fields !== 'object' ||
        Object.keys(fields).some(key => key !== 'plan' && key !== 'settings') || !Object.hasOwn(fields, 'plan')) throw new BadRequestException('Attach a DOCX and an activity plan.');
    const { plan, settings: rawSettings } = fields as { plan: unknown; settings?: unknown };
    if (typeof plan !== 'string') throw new BadRequestException('Invalid module activity plan.');
    let input;
    try { input = JSON.parse(plan); }
    catch { throw new BadRequestException('Invalid module activity plan.'); }
    let settings: unknown;
    if (rawSettings !== undefined) {
      if (typeof rawSettings !== 'string') throw new BadRequestException('Invalid module activity settings.');
      try { settings = JSON.parse(rawSettings); } catch { throw new BadRequestException('Invalid module activity settings.'); }
    }
    return this.modules.generate(ownerId, file.buffer, input, settings);
  }

  @Post(':moduleId/publish')
  @Roles('teacher')
  @HttpCode(200)
  @UseGuards(ModuleOriginGuard)
  @Header('Cache-Control', 'private, no-store')
  publish(@Req() request: Request, @Param('moduleId') moduleId: string) {
    return this.modules.publish(identity(request, 'teacher').ownerId, moduleId);
  }

  @Get('drafts/:moduleId')
  @Roles('teacher')
  @Header('Cache-Control', 'private, no-store')
  getDraft(@Req() request: Request, @Param('moduleId') moduleId: string) {
    return this.modules.getDraft(identity(request, 'teacher').ownerId, moduleId);
  }

  @Post(':moduleId/revisions')
  @Roles('teacher')
  @HttpCode(200)
  @UseGuards(ModuleOriginGuard)
  @Header('Cache-Control', 'private, no-store')
  createRevision(@Req() request: Request, @Param('moduleId') moduleId: string) {
    return this.modules.createRevision(identity(request, 'teacher').ownerId, moduleId);
  }

  @Post('drafts/:moduleId/activities/:activityId/remove')
  @Roles('teacher')
  @HttpCode(200)
  @UseGuards(ModuleOriginGuard)
  @Header('Cache-Control', 'private, no-store')
  removeDraftActivity(@Req() request: Request, @Param('moduleId') moduleId: string, @Param('activityId') activityId: string) {
    return this.modules.removeDraftActivity(identity(request, 'teacher').ownerId, moduleId, activityId);
  }

  @Post('drafts/:moduleId/append')
  @Roles('teacher')
  @UseGuards(ModuleOriginGuard)
  @UseInterceptors(ModuleDocxInterceptor)
  @Header('Cache-Control', 'private, no-store')
  appendDraft(@Req() request: Request, @Param('moduleId') moduleId: string, @Body() fields: unknown, @UploadedFile() file?: Upload) {
    const { ownerId } = identity(request, 'teacher');
    if (!file || !fields || typeof fields !== 'object' || Object.keys(fields).some(key => key !== 'plan' && key !== 'settings') || !Object.hasOwn(fields, 'plan')) {
      throw new BadRequestException('Attach a DOCX and an activity plan.');
    }
    const { plan, settings: rawSettings } = fields as { plan: unknown; settings?: unknown };
    if (typeof plan !== 'string') throw new BadRequestException('Invalid module activity plan.');
    let input;
    try { input = JSON.parse(plan); } catch { throw new BadRequestException('Invalid module activity plan.'); }
    let settings: unknown;
    if (rawSettings !== undefined) {
      if (typeof rawSettings !== 'string') throw new BadRequestException('Invalid module activity settings.');
      try { settings = JSON.parse(rawSettings); } catch { throw new BadRequestException('Invalid module activity settings.'); }
    }
    return this.modules.appendDraft(ownerId, moduleId, file.buffer, input, settings);
  }

  @Patch('drafts/:moduleId')
  @Roles('teacher')
  @UseGuards(ModuleOriginGuard)
  @Header('Cache-Control', 'private, no-store')
  editDraft(@Req() request: Request, @Param('moduleId') moduleId: string, @Body() input: unknown) {
    return this.modules.editDraft(identity(request, 'teacher').ownerId, moduleId, input);
  }

  @Get(':moduleId')
  @Roles('student')
  @Header('Cache-Control', 'private, no-store')
  detail(@Req() request: Request, @Param('moduleId') moduleId: string) {
    return this.modules.learnerDetail(identity(request, 'student').ownerId, moduleId);
  }

  @Post(':moduleId/sections/:sectionId/writing-feedback')
  @HttpCode(200)
  @Roles('student')
  @UseGuards(ModuleOriginGuard)
  @Header('Cache-Control', 'private, no-store')
  writingFeedback(@Req() request: Request, @Param('moduleId') moduleId: string, @Param('sectionId') sectionId: string, @Body() input: unknown) {
    return this.modules.writingFeedback(identity(request, 'student').ownerId, moduleId, sectionId, input);
  }

  @Get(':moduleId/activities/:activityId/hint')
  @Roles('student')
  @Header('Cache-Control', 'private, no-store')
  hint(@Req() request: Request, @Param('moduleId') moduleId: string, @Param('activityId') activityId: string) {
    return this.modules.hint(identity(request, 'student').ownerId, moduleId, activityId);
  }

  @Get(':moduleId/activities/:activityId/visuals/:target')
  @Roles('teacher', 'student')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async visual(@Req() request: Request, @Param('moduleId') moduleId: string, @Param('activityId') activityId: string, @Param('target') target: string) {
    const { ownerId, role } = identity(request);
    if (role !== 'teacher' && role !== 'student') throw new ForbiddenException('Forbidden.');
    const { bytes, mime } = await this.modules.visual(ownerId, role, moduleId, activityId, target);
    return new StreamableFile(bytes, { type: mime });
  }

  @Post(':moduleId/activities/:activityId/attempts')
  @Roles('student')
  @UseGuards(ModuleOriginGuard)
  @Header('Cache-Control', 'private, no-store')
  attempt(@Req() request: Request, @Param('moduleId') moduleId: string, @Param('activityId') activityId: string, @Body() input: unknown) {
    return this.modules.attempt(identity(request, 'student').ownerId, moduleId, activityId, input);
  }
}
