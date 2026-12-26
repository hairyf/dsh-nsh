import type { DshStore as Store } from '../../../client/shared/app-store';

import { DEFAULT_MODEL_ID, ROUTE_PREFIX, isKernelId, providerFromKernelId } from './shared/constants';

type DraftModel = NonNullable<ReturnType<Store['draftSetup']>['model']>;
const originalModels = new WeakMap<DraftModel, DraftModel | undefined>();
export function chooseDraft(store: Store, id: string | null) {
  const current = store.draftSetup().model;
  const original = current?.provider.startsWith(ROUTE_PREFIX) ? originalModels.get(current) : current;
  if (!id) return store.chooseSetup({model: original});
  if (!isKernelId(id)) return;
  const model = {provider: providerFromKernelId(id), model: DEFAULT_MODEL_ID};
  originalModels.set(model, original);
  store.chooseSetup({model});
}
