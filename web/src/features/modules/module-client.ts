import type { AuthSession } from '../../auth-session';
import { validateSynthesisText } from '../../practice-synthesis';
import type { LearnerModuleAnswer, LearnerModuleAttemptResult, LearnerModuleHint } from './ModuleActivityView';
import type { LearnerModuleDetail, LearnerModuleSummary, WritingFeedback } from './StudentModulesView';
import type { GeneratedModuleDraft, TeacherModuleBuilderProps, TeacherModuleSummary } from './TeacherModuleBuilder';

const root = '/api/language-practice/modules';
type Session = Pick<AuthSession, 'getWithRefresh' | 'postLanguagePractice' | 'patchLanguagePractice' | 'synthesize'>;

async function json<T>(response: Response | null | undefined): Promise<T> {
  if (!response) throw new Error('Modules are unavailable. Try again shortly.');
  if (response.status === 413) throw new Error('This DOCX is too large.');
  if (response.status === 429) throw new Error('The module service is busy. Try again shortly.');
  if (response.status === 502) throw Object.assign(new Error('The generated activities did not match your plan. No draft was saved.'), { status: 502 });
  if (!response.ok) throw new Error('The module request could not be completed.');
  return await response.json() as T;
}

export function createModuleClient(session: Session) {
  const upload = (docx: File, plan?: unknown[]) => {
    const form = new FormData();
    form.append('docx', docx, 'module.docx');
    if (plan) form.append('plan', JSON.stringify(plan));
    return form;
  };
  const modulePath = (id: string) => `${root}/${encodeURIComponent(id)}`;
  const teacher: TeacherModuleBuilderProps = {
    inspect: async (docx) => json(await session.postLanguagePractice(`${root}/inspect`, upload(docx))),
    generate: async (docx, plan, settings?: { difficulty: string; englishLevel: string }) => {
      const form = upload(docx, plan);
      if (settings) form.append('settings', JSON.stringify(settings));
      return json(await session.postLanguagePractice(`${root}/drafts`, form));
    },
    publish: async (id) => { await json(await session.postLanguagePractice(`${modulePath(id)}/publish`, {})); },
    saveActivity: async (id, update) => json(await session.patchLanguagePractice(`${root}/drafts/${encodeURIComponent(id)}`, update)),
    listModules: async () => {
      const result = await json<{ modules: TeacherModuleSummary[] }>(await session.getWithRefresh(root));
      if (!Array.isArray(result.modules)) throw new Error('Invalid module catalogue.');
      return result.modules;
    },
    openDraft: async (id) => json<GeneratedModuleDraft>(await session.getWithRefresh(`${root}/drafts/${encodeURIComponent(id)}`)),
    createRevision: async (id) => json<GeneratedModuleDraft>(await session.postLanguagePractice(`${modulePath(id)}/revisions`, {})),
    removeActivity: async (draftId, activityId) => json<GeneratedModuleDraft>(await session.postLanguagePractice(`${root}/drafts/${encodeURIComponent(draftId)}/activities/${encodeURIComponent(activityId)}/remove`, {})),
    appendActivities: async (draftId, docx, plan, settings) => {
      const form = upload(docx, plan);
      form.append('settings', JSON.stringify(settings));
      return json<GeneratedModuleDraft>(await session.postLanguagePractice(`${root}/drafts/${encodeURIComponent(draftId)}/append`, form));
    },
  };
  return {
    teacher,
    loadVisual: async (path: string) => {
      if (!/^\/api\/language-practice\/modules\/[a-f0-9-]{36}\/activities\/[a-f0-9-]{36}\/visuals\/(activity|picture-[1-9][0-9]?)$/.test(path)) throw new Error('Invalid module image.');
      const response = await session.getWithRefresh(path);
      if (!response?.ok || response.headers.get('content-type') !== 'image/jpeg') throw new Error('Module image unavailable.');
      return response.blob();
    },
    listModules: async () => {
      const result = await json<{ modules: LearnerModuleSummary[] }>(await session.getWithRefresh(root));
      if (!Array.isArray(result.modules)) throw new Error('Invalid module catalogue.');
      return result.modules;
    },
    loadModule: async (id: string) => json<LearnerModuleDetail>(await session.getWithRefresh(modulePath(id))),
    submitAttempt: async (id: string, activityId: string, answer: LearnerModuleAnswer) =>
      json<LearnerModuleAttemptResult>(await session.postLanguagePractice(`${modulePath(id)}/activities/${encodeURIComponent(activityId)}/attempts`, answer)),
    writingFeedback: async (moduleId: string, sectionId: string, text: string) =>
      json<WritingFeedback>(await session.postLanguagePractice(`${modulePath(moduleId)}/sections/${encodeURIComponent(sectionId)}/writing-feedback`, { text })),
    loadHint: async (id: string, activityId: string) => {
      const result = await json<LearnerModuleHint>(await session.getWithRefresh(`${modulePath(id)}/activities/${encodeURIComponent(activityId)}/hint`));
      if (typeof result.answer !== 'string' || !result.answer) throw new Error('Answer hint unavailable.');
      if (result.matchingWords !== undefined && (!result.matchingWords || Array.isArray(result.matchingWords) ||
          typeof result.matchingWords !== 'object' || Object.entries(result.matchingWords).some(([id, word]) =>
            !/^picture-[1-9][0-9]?$/.test(id) || typeof word !== 'string' || !word.trim()))) {
        throw new Error('Answer hint unavailable.');
      }
      if (result.orderedTokenIds !== undefined && (!Array.isArray(result.orderedTokenIds) ||
          result.orderedTokenIds.length < 2 || result.orderedTokenIds.length > 64 ||
          result.orderedTokenIds.some(id => typeof id !== 'string' || !/^word-[1-9][0-9]?$/.test(id)) ||
          new Set(result.orderedTokenIds).size !== result.orderedTokenIds.length)) {
        throw new Error('Answer hint unavailable.');
      }
      return result;
    },
    synthesize: async (text: string) => {
      const chunks: string[] = [];
      let current = '';
      for (const word of text.trim().split(/\s+/u)) {
        if (validateSynthesisText(word)) throw new Error('Audio unavailable.');
        const next = current ? `${current} ${word}` : word;
        if (current && validateSynthesisText(next)) {
          chunks.push(current);
          current = word;
        } else current = next;
      }
      if (current) chunks.push(current);
      const audio: Blob[] = [];
      for (const chunk of chunks) {
        const result = await session.synthesize('en', chunk);
        if (!result.ok) throw new Error('Audio unavailable.');
        audio.push(result.wav);
      }
      return audio;
    },
  };
}
