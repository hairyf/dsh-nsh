import { expect, test } from 'bun:test';
import { isPluginInstalled } from '../../../plugins/adapt/types';
import type { DshStore } from '../../shared/app-store';

test('disabled, removed and failed plugins cannot mount through a stale route', () => {
  const bundle = {name:'test', installed:true, enabled:true};
  const row = {moduleName:'test', enabled:true, fiberPhase:'active'};
  const store = {management:{plugins:()=>[row], bundles:()=>[bundle]}} as unknown as DshStore;
  expect(isPluginInstalled(store, 'test')).toBe(true);
  bundle.enabled = false;
  expect(isPluginInstalled(store, 'test')).toBe(false);
  bundle.enabled = true;
  row.fiberPhase = 'failed';
  expect(isPluginInstalled(store, 'test')).toBe(false);
  row.fiberPhase = 'active';
  bundle.installed = false;
  expect(isPluginInstalled(store, 'test')).toBe(false);
});
