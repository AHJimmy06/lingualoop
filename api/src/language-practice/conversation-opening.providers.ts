import { createOpenAIResponsesClient, type OpenAIResponsesClientFactoryOptions } from './coach-runtime.providers';
import { prepareConversationOpening, type ConversationOpeningContext, type ConversationOpeningRequest } from './conversation-opening';
import { loadLanguagePracticeTurnCoachConfig } from './language-practice-turn.providers';

export function createConversationOpeningPreparer(env: NodeJS.ProcessEnv = process.env, options: OpenAIResponsesClientFactoryOptions = {}) {
  try {
    const config = loadLanguagePracticeTurnCoachConfig(env);
    if (!config) return undefined;
    const client = createOpenAIResponsesClient<{ responses: {
      create(request: ConversationOpeningRequest, options: { signal: AbortSignal }): Promise<unknown>;
    } }>(config, options);
    return (context: ConversationOpeningContext) => prepareConversationOpening(context, config.model,
      (request, signal) => client.responses.create(request, { signal }));
  } catch { return undefined; }
}
