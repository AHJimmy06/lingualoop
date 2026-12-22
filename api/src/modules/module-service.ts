import { BadRequestException, HttpException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { generateModuleActivities, ModuleActivityGenerationError, withinModuleActivityDeadline } from './module-activity-generator';
import type { GeneratedModuleActivitySection, ModuleActivityCounts, ModuleActivityGenerationSettings, ModuleActivityProvider } from './module-activity-contract';
import { MODULE_ACTIVITY_LIMITS } from './module-activity-contract';
import { parseModuleDocx } from './module-docx';
import { generateModuleIllustrations } from './module-illustrations';
import type { ModuleImageProvider } from './module-image-provider';
import { gradeModuleActivity, learnerModuleActivity, sentenceHintOrder } from './module-learner';
import type { ModuleStore, ModuleStoreResult, StoredModuleActivity } from './module-store';
import type { ModuleRevisionStore } from './module-revision-store';
import { normalizePracticeImage } from '../language-practice/practice-image';
import { parseModuleObjectivePractice, type ModuleObjectiveProvider } from './module-objective-provider';
import type { StoredObjectivePractice } from './module-objective-store';

function invalidPlan(): never { throw new BadRequestException('Invalid module activity plan.'); }
function value<T>(result: ModuleStoreResult<T>): T {
  if (result.status === 'ok') return result.value;
  if (result.status === 'not-found') throw new NotFoundException('Module or activity not found.');
  if (result.status === 'invalid-input') throw new BadRequestException('Invalid module request.');
  throw new ServiceUnavailableException('Module storage is unavailable.');
}
async function readSource(docx: Buffer) {
  try { return await parseModuleDocx(docx); }
  catch { throw new BadRequestException('Unable to read numbered sections from this DOCX.'); }
}

function projectActivity(moduleId: string, activity: StoredModuleActivity) {
  return learnerModuleActivity(activity, target => ({
    url: `/api/language-practice/modules/${moduleId}/activities/${activity.id}/visuals/${target}`,
    alt: target === 'activity' ? 'Activity illustration' : `Matching illustration ${target.slice('picture-'.length)}`,
  }));
}

function projectObjective(section: { objectivePractice?: StoredObjectivePractice; practiceId?: string }) {
  const practice = section.objectivePractice?.practice;
  return practice ? { practice: { ...practice, ...(practice.mode === 'speaking' && section.practiceId ? { practiceId: section.practiceId } : {}) } } : {};
}

export class ModuleService {
  private activeGenerations = new Set<string>();
  private activeWriting = new Set<string>();
  constructor(private readonly store: ModuleStore, private readonly provider?: ModuleActivityProvider,
    private readonly images?: ModuleImageProvider, private readonly revisions?: ModuleRevisionStore, private readonly objectives?: ModuleObjectiveProvider) {}

  async inspect(docx: Buffer) {
    const source = await readSource(docx);
    return source;
  }

  async generate(ownerId: string, docx: Buffer, plan: unknown, rawSettings?: unknown) {
    if (this.activeGenerations.has(ownerId) || this.activeGenerations.size >= 2) {
      throw new HttpException('Module generation is busy. Try again shortly.', 429);
    }
    this.activeGenerations.add(ownerId);
    try {
      const source = await readSource(docx);
      let settings: ModuleActivityGenerationSettings | undefined;
      if (rawSettings !== undefined) {
        if (!rawSettings || typeof rawSettings !== 'object' || Object.getPrototypeOf(rawSettings) !== Object.prototype ||
            Object.keys(rawSettings).length !== 2 || !Object.hasOwn(rawSettings, 'difficulty') || !Object.hasOwn(rawSettings, 'englishLevel')) return invalidSettings();
        const candidate = rawSettings as Record<string, unknown>;
        if (!['easy', 'medium', 'hard'].includes(candidate.difficulty as string) || !['A1', 'A2', 'B1', 'B2', 'C1', 'C2'].includes(candidate.englishLevel as string)) return invalidSettings();
        settings = candidate as unknown as ModuleActivityGenerationSettings;
      }
      if (!Array.isArray(plan) || !plan.length || plan.length > source.sections.length) return invalidPlan();
      const ids = new Set(source.sections.map(section => section.id));
      const config = new Map<string, ModuleActivityCounts>();
      const enabledObjectives = new Set<string>();
      const reviewedText = new Map<string, string>();
      for (const entry of plan) {
        if (!entry || typeof entry !== 'object' || Object.getPrototypeOf(entry) !== Object.prototype ||
            Object.keys(entry).some(key => !['sectionId', 'counts', 'sourceText', 'objectiveEnabled'].includes(key)) ||
            !Object.hasOwn(entry, 'sectionId') || !Object.hasOwn(entry, 'counts') ||
            typeof entry.sectionId !== 'string' || !ids.has(entry.sectionId) || config.has(entry.sectionId) ||
            !entry.counts || Object.getPrototypeOf(entry.counts) !== Object.prototype) return invalidPlan();
        if (Object.hasOwn(entry.counts, 'reveal-card') || Object.hasOwn(entry.counts, 'look-write')) return invalidPlan();
        if (Object.hasOwn(entry, 'objectiveEnabled') && typeof entry.objectiveEnabled !== 'boolean') return invalidPlan();
        if (entry.objectiveEnabled === true) {
          const objective = source.sections.find(section => section.id === entry.sectionId)?.objective;
          if (!objective || objective.mode === 'general') return invalidPlan();
          enabledObjectives.add(entry.sectionId);
        }
        config.set(entry.sectionId, entry.counts);
        if (Object.hasOwn(entry, 'sourceText')) {
          if (typeof entry.sourceText !== 'string' || !entry.sourceText.trim() ||
              entry.sourceText.length > MODULE_ACTIVITY_LIMITS.sourceChars) return invalidPlan();
          reviewedText.set(entry.sectionId, entry.sourceText);
        }
      }
      let generated: GeneratedModuleActivitySection[];
      try {
        generated = await generateModuleActivities(source.sections.map(section => ({
          source: { id: section.id, title: section.title, text: reviewedText.get(section.id) ?? section.text },
          counts: config.get(section.id) ?? {},
        })), this.provider, settings);
      } catch (error) {
        if (error instanceof ModuleActivityGenerationError) {
          if (error.code === 'invalid-input') return invalidPlan();
          if (error.code === 'invalid-output') throw new HttpException('The AI output did not match the activity plan. No draft was saved.', 502);
        }
        throw new ServiceUnavailableException('Module activity generation is unavailable.');
      }
      const objectiveRequests = source.sections.flatMap(section => enabledObjectives.has(section.id) && section.objective && section.objective.mode !== 'general'
        ? [{ id: section.id, mode: section.objective.mode, objective: section.objective.text, sectionText: reviewedText.get(section.id) ?? section.text }] : []);
      const objectives = await this.prepareObjectives(objectiveRequests, settings);
      if (!generated.some(section => section.activities.length) && !objectives.size) return invalidPlan();
      const bySection = new Map(generated.map(section => [section.sectionId, section.activities]));
      const indices = new Map(generated.flatMap(section => section.activities.map((activity, activityIndex) =>
        [activity.id, { sectionId: section.sectionId, activityIndex }] as const)));
      const assets = await this.illustrate(generated, indices);
      const draft = value(await this.store.saveDraft(ownerId, {
        title: source.title,
        sections: source.sections.map(({ id, title }) => ({ id, title,
          ...(objectives.has(id) ? { objectivePractice: objectives.get(id)! } : {}),
          activities: (bySection.get(id) ?? []).map(({ id: _slot, evidence: _evidence, ...activity }) => activity) })),
      }, assets));
      return {
        id: draft.id, title: draft.title,
        sections: draft.sections.map(section => ({ id: section.id, title: section.title, ...projectObjective(section), activities: section.activities.map(activity => projectDraftActivity(draft.id, activity)), counts: section.activities.reduce<ModuleActivityCounts>((counts, activity) => {
          counts[activity.type] = (counts[activity.type] ?? 0) + 1;
          return counts;
        }, {}) })),
      };
    } finally { this.activeGenerations.delete(ownerId); }
  }

  private async prepareObjectives(requests: { id: string; mode: 'speaking' | 'writing'; objective: string; sectionText: string }[],
    settings: ModuleActivityGenerationSettings = { difficulty: 'medium', englishLevel: 'B1' }) {
    const prepared = new Map<string, StoredObjectivePractice>();
    if (!requests.length) return prepared;
    if (!this.objectives) throw new ServiceUnavailableException('Module objective practice is not configured.');
    const provider = this.objectives;
    try {
      await withinModuleActivityDeadline(70_000, async signal => {
        for (let offset = 0; offset < requests.length; offset += 3) {
          const batch = requests.slice(offset, offset + 3);
          await Promise.all(batch.map(async ({ id, ...request }) => {
            const practice = parseModuleObjectivePractice(await provider.prepare({ ...request, settings }, signal));
            if (practice.mode !== request.mode) throw new Error('Objective mode mismatch');
            prepared.set(id, { practice, settings });
          }));
        }
      });
      return prepared;
    } catch {
      throw new ServiceUnavailableException('Section objective practice could not be prepared. No draft was saved.');
    }
  }

  private async illustrate(generated: GeneratedModuleActivitySection[], indices: Map<string, { sectionId: string; activityIndex: number }>) {
    const activities = generated.flatMap(section => section.activities);
    if (!activities.length) return [];
    if (!this.images) throw new ServiceUnavailableException('Module illustration generation is not configured.');
    try {
      return (await generateModuleIllustrations(activities, this.images)).map(({ slotId, ...asset }) => ({ ...indices.get(slotId)!, ...asset }));
    } catch {
      throw new ServiceUnavailableException('Module illustrations could not be completed. No draft was saved.');
    }
  }

  async listOwned(teacherId: string) { return value(await this.store.listOwned(teacherId)); }
  async publish(teacherId: string, moduleId: string) {
    if (this.revisions) {
      const revision = await this.revisions.publish(teacherId, moduleId);
      if (revision.status === 'ok') return revision.value;
      if (revision.status !== 'not-found') return value(revision);
    }
    return value(await this.store.publish(teacherId, moduleId));
  }
  async createRevision(teacherId: string, moduleId: string) {
    if (!this.revisions) throw new ServiceUnavailableException('Module revisions are not configured.');
    const revision = value(await this.revisions.createDraft(teacherId, moduleId));
    return this.getDraft(teacherId, revision.id);
  }
  async getDraft(teacherId: string, moduleId: string) {
    const draft = value(await this.store.getOwned(teacherId, moduleId));
    if (draft.state !== 'draft') throw new NotFoundException('Module or activity not found.');
    return { id: draft.id, title: draft.title, sections: draft.sections.map(section => ({ id: section.id, title: section.title, ...projectObjective(section),
      activities: section.activities.map(activity => projectDraftActivity(moduleId, activity)),
      counts: section.activities.reduce<ModuleActivityCounts>((counts, activity) => { counts[activity.type] = (counts[activity.type] ?? 0) + 1; return counts; }, {}) })) };
  }
  async removeDraftActivity(teacherId: string, moduleId: string, activityId: string) {
    if (!this.revisions) throw new ServiceUnavailableException('Module revisions are not configured.');
    value(await this.revisions.removeDraftActivity(teacherId, moduleId, activityId));
    return this.getDraft(teacherId, moduleId);
  }

  async appendDraft(teacherId: string, moduleId: string, docx: Buffer, plan: unknown, rawSettings?: unknown) {
    if (this.activeGenerations.has(teacherId) || this.activeGenerations.size >= 2) {
      throw new HttpException('Module generation is busy. Try again shortly.', 429);
    }
    this.activeGenerations.add(teacherId);
    try { return await this.appendDraftActive(teacherId, moduleId, docx, plan, rawSettings); }
    finally { this.activeGenerations.delete(teacherId); }
  }

  private async appendDraftActive(teacherId: string, moduleId: string, docx: Buffer, plan: unknown, rawSettings?: unknown) {
    const current = value(await this.store.getOwned(teacherId, moduleId));
    if (current.state !== 'draft') throw new NotFoundException('Module or activity not found.');
    const source = await readSource(docx);
    if (!Array.isArray(plan) || !plan.length || plan.length > source.sections.length) return invalidPlan();
    const byExistingId = new Map(current.sections.map(section => [section.id, section]));
    const prepared: { sectionId: string; counts: ModuleActivityCounts; sourceText: string; objectiveEnabled: boolean }[] = [];
    const seen = new Set<string>();
    for (const entry of plan) {
      if (!entry || typeof entry !== 'object' || Object.getPrototypeOf(entry) !== Object.prototype ||
          Object.keys(entry).some(key => !['sectionId', 'counts', 'sourceText', 'objectiveEnabled'].includes(key)) ||
          typeof entry.sectionId !== 'string' || seen.has(entry.sectionId) || !byExistingId.has(entry.sectionId) ||
          !entry.counts || typeof entry.counts !== 'object' || Object.getPrototypeOf(entry.counts) !== Object.prototype) return invalidPlan();
      const extracted = source.sections.find(section => section.id === entry.sectionId);
      if (!extracted) return invalidPlan();
      if (Object.hasOwn(entry.counts, 'reveal-card') || Object.hasOwn(entry.counts, 'look-write')) return invalidPlan();
      if (Object.hasOwn(entry, 'objectiveEnabled') && typeof entry.objectiveEnabled !== 'boolean') return invalidPlan();
      const objectiveEnabled = entry.objectiveEnabled === true;
      if (objectiveEnabled && (!extracted.objective || extracted.objective.mode === 'general' || byExistingId.get(entry.sectionId)?.objectivePractice)) return invalidPlan();
      if (Object.hasOwn(entry, 'sourceText') && (typeof entry.sourceText !== 'string' || !entry.sourceText.trim() || entry.sourceText.length > MODULE_ACTIVITY_LIMITS.sourceChars)) return invalidPlan();
      prepared.push({ sectionId: entry.sectionId, counts: entry.counts, sourceText: entry.sourceText ?? extracted.text, objectiveEnabled });
      seen.add(entry.sectionId);
    }
    let settings: ModuleActivityGenerationSettings | undefined;
    if (rawSettings !== undefined) {
      if (!rawSettings || typeof rawSettings !== 'object' || Object.getPrototypeOf(rawSettings) !== Object.prototype ||
          Object.keys(rawSettings).length !== 2 || !Object.hasOwn(rawSettings, 'difficulty') || !Object.hasOwn(rawSettings, 'englishLevel')) return invalidSettings();
      const candidate = rawSettings as Record<string, unknown>;
      if (!['easy', 'medium', 'hard'].includes(candidate.difficulty as string) || !['A1', 'A2', 'B1', 'B2', 'C1', 'C2'].includes(candidate.englishLevel as string)) return invalidSettings();
      settings = candidate as unknown as ModuleActivityGenerationSettings;
    }
    let generated: GeneratedModuleActivitySection[];
    try { generated = await generateModuleActivities(prepared.map(item => {
      const extracted = source.sections.find(section => section.id === item.sectionId)!;
      return { source: { id: extracted.id, title: extracted.title, text: item.sourceText }, counts: item.counts };
    }), this.provider, settings); }
    catch (error) {
      if (error instanceof ModuleActivityGenerationError) {
        if (error.code === 'invalid-input') return invalidPlan();
        if (error.code === 'invalid-output') throw new HttpException('The AI output did not match the activity plan. No draft was saved.', 502);
      }
      throw new ServiceUnavailableException('Module activity generation is unavailable.');
    }
    const objectiveRequests = prepared.flatMap(item => {
      const objective = source.sections.find(section => section.id === item.sectionId)?.objective;
      return item.objectiveEnabled && objective && objective.mode !== 'general'
        ? [{ id: item.sectionId, mode: objective.mode, objective: objective.text, sectionText: item.sourceText }] : [];
    });
    const objectives = await this.prepareObjectives(objectiveRequests, settings);
    const bySection = new Map(generated.map(section => [section.sectionId, section.activities]));
    const active = prepared.filter(item => bySection.get(item.sectionId)?.length || objectives.has(item.sectionId));
    if (!active.length) return invalidPlan();
    const indices = new Map(generated.flatMap(section => section.activities.map((activity, activityIndex) => [activity.id, { sectionId: section.sectionId, activityIndex }] as const)));
    const assets = await this.illustrate(generated, indices);
    const sections = active.map(({ sectionId }) => ({ id: sectionId, title: byExistingId.get(sectionId)!.title,
      ...(objectives.has(sectionId) ? { objectivePractice: objectives.get(sectionId)! } : {}),
      activities: (bySection.get(sectionId) ?? []).map(({ id: _slot, evidence: _evidence, ...activity }) => activity) }));
    const appended = value(await this.store.appendDraftActivities(teacherId, moduleId, sections, assets));
    return { id: appended.id, title: appended.title, sections: appended.sections.map(section => ({ id: section.id, title: section.title, ...projectObjective(section),
      activities: section.activities.map(activity => projectDraftActivity(moduleId, activity)),
      counts: section.activities.reduce<ModuleActivityCounts>((counts, activity) => { counts[activity.type] = (counts[activity.type] ?? 0) + 1; return counts; }, {}) })) };
  }
  async editDraft(teacherId: string, moduleId: string, input: unknown) {
    if (!input || typeof input !== 'object' || Object.getPrototypeOf(input) !== Object.prototype) throw new BadRequestException('Invalid module edit.');
    const body = input as Record<string, unknown>;
    if (typeof body.activityId !== 'string' || typeof body.prompt !== 'string' || Object.keys(body).some(k => !['activityId','prompt','answers','correctIndex','imageDataUrl','imageTarget','content'].includes(k))) throw new BadRequestException('Invalid module edit.');
    if (body.content !== undefined && (!body.content || typeof body.content !== 'object' || Array.isArray(body.content) || Object.getPrototypeOf(body.content) !== Object.prototype ||
        Object.keys(body.content).some(key => !['sentence', 'passage', 'readAloud', 'statement'].includes(key)) ||
        Object.values(body.content).some(value => typeof value !== 'string'))) throw new BadRequestException('Invalid module edit.');
    let image;
    if (body.imageDataUrl !== undefined) {
      // Keep the JSON request below Nest's default parser ceiling; clients should downscale first.
      if (typeof body.imageDataUrl !== 'string' || body.imageDataUrl.length > 80_000) throw new BadRequestException('Invalid module image.');
      const match = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(body.imageDataUrl);
      if (!match) throw new BadRequestException('Invalid module image.');
      try { image = await normalizePracticeImage(Buffer.from(match[2], 'base64'), `image/${match[1]}`); }
      catch { throw new BadRequestException('Invalid module image.'); }
    }
    const target = body.imageTarget ?? 'activity';
    if (target !== 'activity' && (typeof target !== 'string' || !/^picture-(?:[1-9]|[12][0-9]|3[0-2])$/.test(target))) throw new BadRequestException('Invalid module image target.');
    const result = value(await this.store.editDraftActivity(teacherId, moduleId, body.activityId, body.prompt,
      body.answers as string[] | undefined, image, target as 'activity' | `picture-${number}`, body.correctIndex, body.content as { sentence?: string; passage?: string; readAloud?: string; statement?: string } | undefined));
    return { id: result.id, title: result.title, sections: result.sections.map(section => ({ id: section.id, title: section.title, ...projectObjective(section),
      activities: section.activities.map(activity => projectDraftActivity(moduleId, activity)),
      counts: section.activities.reduce<ModuleActivityCounts>((counts, activity) => { counts[activity.type] = (counts[activity.type] ?? 0) + 1; return counts; }, {}) })) };
  }
  async listPublished(studentId?: string) { return value(await this.store.listPublished(studentId)); }

  async visual(ownerId: string, role: 'teacher' | 'student', moduleId: string, activityId: string, target: string) {
    return value(role === 'teacher'
      ? await this.store.getOwnedVisual(ownerId, moduleId, activityId, target)
      : await this.store.getPublishedVisual(moduleId, activityId, target));
  }

  async learnerDetail(studentId: string, moduleId: string) {
    const module = value(await this.store.getPublishedForService(moduleId));
    const attempts = value(await this.store.listOwnAttempts(studentId, moduleId));
    const byActivity = new Map<string, { attempts: number; firstScore: number | null; bestScore: number | null; completed: boolean }>();
    for (const { activityId, score } of attempts) {
      const progress = byActivity.get(activityId) ?? { attempts: 0, firstScore: score, bestScore: null, completed: true };
      progress.attempts += 1;
      if (score !== null) progress.bestScore = progress.bestScore === null ? score : Math.max(progress.bestScore, score);
      byActivity.set(activityId, progress);
    }
    return {
      ...module,
      sections: module.sections.map(section => ({ id: section.id, title: section.title, ...projectObjective(section), activities: section.activities.filter(activity => !['reveal-card', 'look-write'].includes(activity.type)).map(activity => ({
        ...projectActivity(moduleId, activity),
        progress: byActivity.get(activity.id) ?? { attempts: 0, firstScore: null, bestScore: null, completed: false },
      })) })),
    };
  }

  async writingFeedback(studentId: string, moduleId: string, sectionId: string, body: unknown) {
    if (!body || typeof body !== 'object' || Object.getPrototypeOf(body) !== Object.prototype ||
        Object.keys(body).length !== 1 || !Object.hasOwn(body, 'text')) throw new BadRequestException('Enter a written response.');
    const { text } = body as { text: unknown };
    if (typeof text !== 'string' || !text.trim() || text.length > 4000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(text)) {
      throw new BadRequestException('Enter a response of up to 4,000 characters.');
    }
    const module = value(await this.store.getPublishedForService(moduleId));
    const content = module.sections.find(section => section.id === sectionId)?.objectivePractice;
    if (!content || content.practice.mode !== 'writing') throw new NotFoundException('Writing practice not found.');
    const provider = this.objectives;
    if (!provider) throw new ServiceUnavailableException('Writing feedback is not configured.');
    if (this.activeWriting.has(studentId) || this.activeWriting.size >= 4) throw new HttpException('Writing feedback is busy. Try again shortly.', 429);
    this.activeWriting.add(studentId);
    try {
      const { practice, settings } = content;
      return await withinModuleActivityDeadline(25_000, signal => provider.review({ practice, settings, text: text.trim() }, signal));
    } catch {
      throw new ServiceUnavailableException('Writing feedback is temporarily unavailable.');
    } finally {
      this.activeWriting.delete(studentId);
    }
  }

  async attempt(studentId: string, moduleId: string, activityId: string, input: unknown) {
    const module = value(await this.store.getPublishedForService(moduleId));
    const activity = module.sections.flatMap(section => section.activities).find(item => item.id === activityId && !['reveal-card', 'look-write'].includes(item.type));
    if (!activity) throw new NotFoundException('Module or activity not found.');
    let grade;
    try { grade = gradeModuleActivity(activity, input); }
    catch { throw new BadRequestException('Invalid activity response.'); }
    value(await this.store.appendAttempt(studentId, moduleId, activityId, grade.score));
    return grade;
  }

  async hint(studentId: string, moduleId: string, activityId: string) {
    void studentId;
    const module = value(await this.store.getPublishedForService(moduleId));
    const activity = module.sections.flatMap(section => section.activities).find(item => item.id === activityId && !['reveal-card', 'look-write'].includes(item.type));
    if (!activity) throw new NotFoundException('Module or activity not found.');
    switch (activity.type) {
      case 'match-pictures-words': {
        const pairs = activity.pairs.map((pair, index) => [`picture-${index + 1}`, pair.word] as const);
        return { answer: pairs.map(([id, word]) => `${id}: ${word}`).join('; '), matchingWords: Object.fromEntries(pairs) };
      }
      case 'build-sentence': return { answer: activity.tokens.join(' '), orderedTokenIds: sentenceHintOrder(activity.tokens) };
      case 'fill-blank': case 'look-write': return { answer: activity.acceptedAnswers[0] };
      case 'read-choose': return { answer: activity.options[activity.correctIndex] };
      case 'listen-decide': return { answer: String(activity.correctAnswer) };
      case 'reveal-card': throw new NotFoundException('Module or activity not found.');
    }
  }
}

function invalidSettings(): never { throw new BadRequestException('Invalid module activity settings.'); }

function projectDraftActivity(moduleId: string, activity: StoredModuleActivity) {
  return {
    ...projectActivity(moduleId, activity),
    answers: activityAnswers(activity),
    ...(activity.type === 'read-choose' ? { correctIndex: activity.correctIndex } : {}),
  };
}

function activityAnswers(activity: StoredModuleActivity): string[] {
  switch (activity.type) {
    case 'match-pictures-words': return activity.pairs.map(pair => pair.word);
    case 'build-sentence': return activity.tokens;
    case 'fill-blank': case 'look-write': return activity.acceptedAnswers;
    case 'read-choose': return activity.options;
    case 'listen-decide': return [String(activity.correctAnswer)];
    case 'reveal-card': return [activity.answer];
  }
}
