import { useAtomValue } from "@effect/atom-react";

import { environmentPresentations } from "../../state/presentation";
import type { StripPresentations } from "./homeProviders.logic";

/**
 * The Usage page's limits source: each environment's live server config, which carries provider
 * status and limits as the server pushes them. Reading it starts no check and no usage scan.
 */
export function useHomeProviderPresentations(): StripPresentations {
  return useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
}
