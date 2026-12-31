import { lazy, Suspense, useState, type ComponentType, type FunctionComponent, type ReactNode } from 'react';

import { ScreenLoading } from '../components/LoadingLine';
import { reloadForMissingScript } from './app-version';

type PropsOf<Screen> = Screen extends (props: infer Props) => ReactNode
  ? unknown extends Props
    ? object
    : NonNullable<Props>
  : never;

/** `load` fetches the script ahead of time. It leaves the page alone when that fails; opening the screen asks again. */
export type LazyScreen<Props> = FunctionComponent<Props> & { load(): Promise<void> };

/**
 * A screen whose script is fetched when it is opened (#4977): the export `name` of the module that `load` imports.
 * Until it is there the page shows `loading`. When a release replaced the script meanwhile, the page opens once more in
 * the new version; message boxes keep their text through that (`message-draft.ts`). Any other failure is the screen's
 * error, and its Try again fetches anew.
 */
export function lazyScreen<Module, Name extends keyof Module>(
  load: () => Promise<Module>,
  name: Name,
  loading: ReactNode = <ScreenLoading />,
  reload: () => Promise<boolean> = reloadForMissingScript,
): LazyScreen<PropsOf<Module[Name]>> {
  type Props = PropsOf<Module[Name]> & object;
  let loaded: ComponentType<Props> | undefined;
  const ahead = async () => {
    loaded = (await load())[name] as ComponentType<Props>;
  };
  const fetchScreen = async () => {
    try {
      await ahead();
    } catch (error) {
      if (!(await reload())) throw error;
      // The page is going away; it keeps the loading state until then.
      await new Promise<never>(() => {});
    }
    return { default: loaded! };
  };
  function Opened(props: PropsOf<Module[Name]>) {
    // Held outside the boundary: after an error a new attempt mounts this again and asks again.
    const [Screen] = useState<ComponentType<Props>>(() => loaded ?? lazy(fetchScreen));
    return (
      <Suspense fallback={loading}>
        <Screen {...(props as Props)} />
      </Suspense>
    );
  }
  return Object.assign(Opened, { load: ahead });
}
