import { randomInt } from 'node:crypto';
import { normalizeModuleActivityAnswer } from './module-activity-contract';
import type { StoredModuleActivity } from './module-store';

export interface ModuleActivityVisual { url: string; alt: string }
type FindVisual = (target: 'activity' | `picture-${number}`) => ModuleActivityVisual | undefined;
export interface ModuleActivityResult { score: number | null; feedback: string; revealedAnswer?: string; matchResults?: Record<string, boolean> }

function tokenKeys(tokens: string[]) {
  const pool = [...tokens].sort().map((text, index) => ({ id: `word-${index + 1}`, text }));
  const byText = new Map<string, string[]>();
  for (const { id, text } of pool) {
    const ids = byText.get(text) ?? [];
    ids.push(id);
    byText.set(text, ids);
  }
  return { pool, byText };
}

export function sentenceHintOrder(tokens: string[]): string[] {
  const { byText } = tokenKeys(tokens);
  // Each occurrence consumes its own ID, even when two words are identical.
  return tokens.map(text => byText.get(text)!.shift()!);
}

function sentenceDisplay(tokens: string[]) {
  const { pool } = tokenKeys(tokens);
  for (let i = pool.length - 1; i > 0; i--) {
    const target = randomInt(i + 1);
    [pool[i], pool[target]] = [pool[target], pool[i]];
  }
  // Do not present a pre-solved sentence, even if the shuffle returned the solution.
  if (pool.every(({ text }, i) => text === tokens[i])) {
    const firstDifferent = pool.findIndex(({ text }) => text !== pool[0].text);
    if (firstDifferent > 0) [pool[0], pool[firstDifferent]] = [pool[firstDifferent], pool[0]];
  }
  return pool;
}

/** Explicit learner projection: never spread the internal activity, evidence, image prompts or answer key. */
export function learnerModuleActivity(activity: StoredModuleActivity, findVisual: FindVisual = () => undefined) {
  const base = { id: activity.id, prompt: activity.prompt, visual: findVisual('activity') };
  switch (activity.type) {
    case 'match-pictures-words':
      return { ...base, type: activity.type, words: activity.pairs.map(p => p.word).sort(), pictures: activity.pairs.map((_, i) => {
        const id = `picture-${i + 1}` as const;
        return { id, visual: findVisual(id) };
      }) };
    case 'build-sentence': return { ...base, type: activity.type, tokens: sentenceDisplay(activity.tokens) };
    case 'fill-blank': return { ...base, type: activity.type, sentence: activity.sentence };
    case 'read-choose': return { ...base, type: activity.type, passage: activity.passage, options: [...activity.options] };
    case 'listen-decide': return { ...base, type: activity.type, readAloud: activity.readAloud, statement: activity.statement };
    case 'reveal-card': return { ...base, prompt: 'Look at the picture, then reveal the phrase.', type: activity.type };
    case 'look-write': return { ...base, type: activity.type, keywords: lookWriteKeywords(activity.acceptedAnswers, activity.prompt) };
  }
}

const stopwords = new Set('a an and are as at be by for from had has have he her him his i in is it its of on or our she that the their them they this to was we were will with you your'.split(' '));
function lookWriteKeywords(answers: string[], prompt: string): string[] | undefined {
  const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu) ?? [];
  const answerWords = answers.map(words);
  const completeAnswers = new Set(answerWords.map(items => items.join(' ')));
  const answerVocabulary = new Set(answerWords.flat());
  const useful = (items: string[]) => [...new Set(items.filter(word => word.length > 1 && !stopwords.has(word)))];
  const hints = useful(answerWords[0] ?? []).slice(0, 8);
  // Short exercises may have a one-word solution. In that case use context
  // already shown in the prompt rather than revealing the solution itself.
  while (hints.length && completeAnswers.has(hints.join(' '))) hints.pop();
  if (hints.length) return hints;
  const context = useful(words(prompt)).filter(word => !answerVocabulary.has(word)).slice(0, 4);
  return context.length ? context : undefined;
}

function invalid(): never { throw new TypeError('Invalid activity response.'); }
function exact(input: unknown, keys: string[]): Record<string, unknown> {
  if (typeof input !== 'object' || !input || Object.getPrototypeOf(input) !== Object.prototype) return invalid();
  if (Object.keys(input).length !== keys.length || keys.some(key => !Object.hasOwn(input, key))) return invalid();
  return input as Record<string, unknown>;
}
function score(correct: boolean): ModuleActivityResult {
  return correct ? { score: 100, feedback: 'Well done!' } : { score: 0, feedback: 'Not quite. Try again.' };
}

/** Reject malformed/incomplete submissions instead of recording a scored attempt. */
export function gradeModuleActivity(activity: StoredModuleActivity, input: unknown): ModuleActivityResult {
  switch (activity.type) {
    case 'match-pictures-words': {
      const ids = activity.pairs.map((_, i) => `picture-${i + 1}`);
      const matches = exact(exact(input, ['matches']).matches, ids);
      const words = ids.map(id => matches[id]);
      if (new Set(words).size !== words.length || words.some(word => !activity.pairs.some(pair => pair.word === word))) return invalid();
      const matchResults = Object.fromEntries(ids.map((id, i) => [id, activity.pairs[i].word === words[i]]));
      const result = score(Object.values(matchResults).every(Boolean));
      return { ...result, matchResults };
    }
    case 'build-sentence': {
      const { order } = exact(input, ['order']);
      if (!Array.isArray(order) || order.length !== activity.tokens.length || new Set(order).size !== order.length) return invalid();
      const tokens = new Map(tokenKeys(activity.tokens).pool.map(({ id, text }) => [id, text]));
      if (order.some(id => typeof id !== 'string' || !tokens.has(id))) return invalid();
      return score(order.every((id, i) => tokens.get(id) === activity.tokens[i]));
    }
    case 'fill-blank':
    case 'look-write': {
      const { text } = exact(input, ['text']);
      if (typeof text !== 'string' || text.length > 400) return invalid();
      const answer = normalizeModuleActivityAnswer(text);
      if (!answer) return invalid();
      return score(activity.acceptedAnswers.some(candidate => normalizeModuleActivityAnswer(candidate) === answer));
    }
    case 'read-choose': {
      const { selected } = exact(input, ['selected']);
      if (typeof selected !== 'number' || !Number.isInteger(selected) || selected < 0 || selected >= activity.options.length) return invalid();
      return score(selected === activity.correctIndex);
    }
    case 'listen-decide': {
      const { value } = exact(input, ['value']);
      if (typeof value !== 'boolean') return invalid();
      return score(value === activity.correctAnswer);
    }
    case 'reveal-card': return invalid();
  }
}
