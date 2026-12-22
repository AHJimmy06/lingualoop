import type { NormalizedPracticeImage } from '../language-practice/practice-image';
import { MODULE_ACTIVITY_LIMITS, normalizeModuleActivityAnswer, type ModuleActivity } from './module-activity-contract';
import { withinModuleActivityDeadline } from './module-activity-generator';
import { isModuleImageConcept, MODULE_IMAGE_LIMITS as limits, ModuleImageGenerationError, type ModuleImageProvider } from './module-image-provider';

export interface ModuleIllustration extends NormalizedPracticeImage {
  slotId: string;
  target: 'activity' | `picture-${number}`;
}
type PlannedTarget = Pick<ModuleIllustration, 'slotId' | 'target'> & { concept: string };
type DeadlineOptions = { callMs?: number; batchMs?: number };

function invalid(): never { throw new ModuleImageGenerationError('invalid-plan'); }

function planIllustrations(activities: readonly ModuleActivity[]): PlannedTarget[] {
  if (!Array.isArray(activities) || activities.length > MODULE_ACTIVITY_LIMITS.perRun) invalid();
  const slots = new Set<string>();
  const targets: PlannedTarget[] = [];
  for (const activity of activities) {
    if (!activity || typeof activity.id !== 'string' || activity.id.length > MODULE_ACTIVITY_LIMITS.sectionIdChars + 32 ||
        !/^[a-z0-9][a-z0-9._:-]*$/i.test(activity.id) || /\s/u.test(activity.id) || slots.has(activity.id) ||
        !isModuleImageConcept(activity.imageConcept)) invalid();
    slots.add(activity.id);
    if (activity.type !== 'match-pictures-words') {
      targets.push({ slotId: activity.id, target: 'activity', concept: activity.imageConcept });
      continue;
    }
    if (!Array.isArray(activity.pairs) || activity.pairs.length < 2 || activity.pairs.length > 6) invalid();
    const pairConcepts = new Set<string>();
    for (const [index, pair] of activity.pairs.entries()) {
      if (!pair || !isModuleImageConcept(pair.imageConcept)) invalid();
      const key = normalizeModuleActivityAnswer(pair.imageConcept);
      if (pairConcepts.has(key)) invalid();
      pairConcepts.add(key);
      targets.push({ slotId: activity.id, target: `picture-${index + 1}`, concept: pair.imageConcept });
    }
  }
  return targets;
}

function isProviderImage(image: NormalizedPracticeImage | undefined): image is NormalizedPracticeImage {
  const bytes = image?.bytes;
  // The provider owns normalization; reject missing/oversized results or a mismatched envelope.
  return image?.mime === 'image/jpeg' && Buffer.isBuffer(bytes) && bytes.length >= 4 &&
    bytes.length <= limits.bytesPerAsset && bytes[0] === 0xff && bytes[1] === 0xd8 &&
    bytes[bytes.length - 2] === 0xff && bytes[bytes.length - 1] === 0xd9;
}

/** Generate every target or reject; only the caller may persist the returned batch. */
export async function generateModuleIllustrations(
  activities: readonly ModuleActivity[], provider?: ModuleImageProvider,
  { callMs = limits.callMs, batchMs = limits.batchMs }: DeadlineOptions = {},
): Promise<ModuleIllustration[]> {
  const targets = planIllustrations(activities);
  const concepts = [...new Set(targets.map(target => target.concept))];
  if (concepts.length > limits.uniqueAssets) throw new ModuleImageGenerationError('limit');
  if (!concepts.length) return [];
  if (!provider || !Number.isFinite(callMs) || callMs <= 0 || callMs > limits.callMs ||
      !Number.isFinite(batchMs) || batchMs <= 0 || batchMs > limits.batchMs) invalidProvider();

  try {
    return await withinModuleActivityDeadline(batchMs, async batchSignal => {
      const stop = new AbortController();
      const signal = AbortSignal.any([batchSignal, stop.signal]);
      const images = new Map<string, NormalizedPracticeImage>();
      let next = 0;
      async function worker(client: ModuleImageProvider) {
        try {
          while (!signal.aborted && next < concepts.length) {
            const concept = concepts[next++];
            const image = await withinModuleActivityDeadline(callMs, callSignal => {
              if (callSignal.aborted) invalidProvider();
              return client.generate(concept, callSignal);
            }, signal);
            if (!isProviderImage(image)) invalidProvider();
            images.set(concept, { bytes: image.bytes, mime: image.mime });
          }
        } catch {
          stop.abort();
          invalidProvider();
        }
      }
      await Promise.all(Array.from({ length: Math.min(concepts.length, limits.concurrency) }, () => worker(provider)));
      if (signal.aborted || images.size !== concepts.length) invalidProvider();
      // No captions, concepts, or answers are returned for use as alt text.
      return targets.map(({ slotId, target, concept }) => ({ slotId, target, ...images.get(concept)! }));
    });
  } catch {
    invalidProvider();
  }
}

function invalidProvider(): never { throw new ModuleImageGenerationError('unavailable'); }
