// The app's own native module that lets a clipping job go on while FicShelf is off screen (modules/keep-going, iOS). Builds
// without it (an older one on the phone, the web build, tests) get undefined, and jobs pause as they always did.

import { requireOptionalNativeModule } from 'expo';

/** What keeps the app running off screen: iOS's continued task, the silent sound, or only the usual half minute. */
export type Held = 'continued' | 'quiet' | 'short' | '';

export interface KeepGoing {
  /** Asks iOS to let the work go on later, while the app is in front; '' when it said yes, else why not. */
  begin(title: string, subtitle: string): Promise<string>;
  progress(steps: number, subtitle: string): Promise<void>;
  end(done: boolean): Promise<void>;
  /** The app left the screen; `host`: the job's page, to be kept awake. */
  hold(host: string, allowQuiet: boolean): Promise<Held>;
  release(): Promise<void>;
  addListener(event: 'onEnded', fn: (e: { why: string }) => void): { remove(): void };
}

export const keepGoing = requireOptionalNativeModule<KeepGoing>('KeepGoing') ?? undefined;
