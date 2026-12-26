import { useSyncExternalStore } from 'react';
import type { Connect } from './index.js';

/** Whether somebody is signed in; the component is drawn again when that changes. For React and React Native. */
export function useSignedIn(connect: Connect): boolean {
  const signedIn = () => connect.signedIn;
  return useSyncExternalStore((changed) => connect.subscribe(changed), signedIn, signedIn);
}
