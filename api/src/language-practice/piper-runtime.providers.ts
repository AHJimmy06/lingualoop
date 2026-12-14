import { Injectable, type OnApplicationShutdown, type Provider } from '@nestjs/common';
import { isAbsolute, resolve } from 'node:path';
import { PiperHost } from './piper-host';

export const PIPER_RUNTIME = Symbol('PIPER_RUNTIME');

export type PiperVoiceConfiguration = {
  executable: string;
  modelPath: string;
  modelSha256: string;
  sidecarSha256: string;
};
export type PiperRuntimeConfiguration = Record<'en' | 'es', PiperVoiceConfiguration>;
export type PiperHostLike = { synthesize(text: string): Promise<Buffer> };

function isExactAbsolutePath(value: unknown): value is string {
  if (typeof value !== 'string' || value.length < 2 || value.includes('\0') || !isAbsolute(value) ||
      value.split(/[\\/]+/).some((part) => part === '.' || part === '..')) return false;
  return process.platform === 'win32'
    ? resolve(value).toLowerCase() === value.replaceAll('/', '\\').replace(/\\+$/, '').toLowerCase()
    : resolve(value) === value;
}

export function loadPiperRuntimeConfiguration(
  env: NodeJS.ProcessEnv = process.env,
): PiperRuntimeConfiguration | undefined {
  try {
    const executable = env.LANGUAGE_PRACTICE_PIPER_PATH;
    const voices = {} as PiperRuntimeConfiguration;
    if (!isExactAbsolutePath(executable)) return undefined;
    for (const voice of ['en', 'es'] as const) {
      const modelPath = env[`LANGUAGE_PRACTICE_PIPER_MODEL_${voice.toUpperCase()}`];
      const modelSha256 = env[`LINGUALOOP_PIPER_MODEL_${voice.toUpperCase()}_SHA256`];
      const sidecarSha256 = env[`LINGUALOOP_PIPER_SIDECAR_${voice.toUpperCase()}_SHA256`];
      if (!isExactAbsolutePath(modelPath) || !modelPath.endsWith('.onnx') ||
          typeof modelSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(modelSha256) ||
          typeof sidecarSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sidecarSha256)) return undefined;
      voices[voice] = { executable, modelPath, modelSha256, sidecarSha256 };
    }
    return voices;
  } catch {
    return undefined;
  }
}

type Voice = 'en' | 'es';
type ManagedHost = Pick<PiperHost, 'start' | 'shutdown' | 'synthesize' | 'stopped' | 'canReplace'>;
type CreateHost = (configuration: ConstructorParameters<typeof PiperHost>[0]) => ManagedHost;

/** Retain one warm process per voice; a stopped process is never reused. */
@Injectable()
export class PiperRuntimeHost implements OnApplicationShutdown {
  private readonly hosts: Partial<Record<Voice, ManagedHost>> = {};
  private readonly recoveries: Partial<Record<Voice, Promise<ManagedHost>>> = {};
  private shutdown?: Promise<void>;

  constructor(
    private readonly configuration: PiperRuntimeConfiguration,
    private readonly createHost: CreateHost = (configuration) => new PiperHost(configuration),
  ) {}

  async start(): Promise<void> {
    await Promise.all((['en', 'es'] as const).map(async (voice) => (await this.currentHost(voice)).start()));
  }

  getHost(voice: Voice): PiperHostLike {
    return { synthesize: (text) => this.synthesize(voice, text) };
  }

  private create(voice: Voice): ManagedHost {
    return this.createHost({
      voice,
      ...this.configuration[voice],
      startupTimeoutMs: 30_000,
      reportFailure: (reason) => console.warn('piper failure', { voice, reason }),
    });
  }

  private async currentHost(voice: Voice): Promise<ManagedHost> {
    if (this.shutdown) throw new Error('Piper runtime is stopped');
    if (this.recoveries[voice]) return this.recoveries[voice];
    const host = this.hosts[voice] ??= this.create(voice);
    return host.stopped ? this.recover(voice, host) : host;
  }

  private async synthesize(voice: Voice, text: string): Promise<Buffer> {
    const host = await this.currentHost(voice);
    if (this.shutdown) throw new Error('Piper runtime is stopped');
    try {
      return await host.synthesize(text);
    } catch (error) {
      if (host.stopped && !this.shutdown && this.hosts[voice] === host) {
        void this.recover(voice, host).catch(() => { /* the next request can recover again */ });
      }
      throw error;
    }
  }

  private recover(voice: Voice, stopped: ManagedHost): Promise<ManagedHost> {
    const pending = this.recoveries[voice];
    if (pending) return pending;
    const replacement = Promise.resolve().then(async () => {
      await stopped.shutdown();
      if (this.shutdown) throw new Error('Piper runtime is stopped');
      if (!stopped.canReplace) throw new Error('Piper process did not terminate');
      const fresh = this.hosts[voice] = this.create(voice);
      await fresh.start();
      return fresh;
    }).finally(() => { delete this.recoveries[voice]; });
    this.recoveries[voice] = replacement;
    return replacement;
  }

  onApplicationShutdown(): Promise<void> {
    this.shutdown ??= Promise.resolve().then(async () => {
      const stops = Object.values(this.hosts).map((host) => host.shutdown());
      await Promise.allSettled([...stops, ...Object.values(this.recoveries)]);
    });
    return this.shutdown;
  }
}

export function createPiperRuntimeProviders(configuration: PiperRuntimeConfiguration): Provider[] {
  return [{ provide: PIPER_RUNTIME, useFactory: () => new PiperRuntimeHost(configuration) }];
}
