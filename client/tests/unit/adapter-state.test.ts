import { expect, test } from 'bun:test';
import { isPluginInstalled } from "../../inject/activation";
import type { DshStore } from '../../shared/app-store';
import { pluginComponents } from '../../shared/plugin-catalog';
import type { Bundle } from '../../shared/contracts/management';

test("component identity survives out-of-order inventory reads without guessing by module", () => {
  const bundle = { rows: [{ rowId: "ui-demo", moduleName: "demo", entryId: "current" }] } as Bundle;
  expect(pluginComponents(bundle, [], "en")[0].entryId).toBe("current");
  const entry = { entryId: "next", moduleName: "demo", enabled: true, patchId: "ui-demo" };
  const other = { ...entry, entryId: "other", patchId: "other" };
  expect(pluginComponents(bundle, [other, entry], "en")[0].entryId).toBe("next");
  expect(pluginComponents(bundle, [other], "en")[0].entryId).toBe("current");
});

test('localized component metadata follows Host order, preserving brand names and entry identifiers', () => {
  const entries = [
    {entryId:'other', moduleName:'provider', enabled:true},
    {entryId:'main', moduleName:'provider', enabled:false, meta:{ description:{zh:'提供方说明', en:'Provider description'} }},
  ];
  const bundle = {rows:[
    {rowId:'one', entryId:'main', moduleName:'provider', meta:{title:{zh:'GitHub 变更请求',en:'GitHub change requests'}}},
    {rowId:'two', entryId:'other', moduleName:'provider', meta:{title:'API access',description:'Original description'}},
    {rowId:'unmounted', moduleName:'provider'},
  ]} as Bundle;
  const zh = pluginComponents(bundle, entries, 'zh-CN');
  expect(zh.map(row => [row.entryId,row.title,row.description,row.enabled])).toEqual([
    ['main','GitHub 变更请求','提供方说明',false],['other','API access','Original description',true],
    [undefined,'unmounted',undefined,false],
  ]);
  const en = pluginComponents(bundle, entries, 'en');
  expect(en.map(row => row.title)).toEqual(['GitHub Change Requests','API Access','Unmounted']);
  expect(en[0].description).toBe('Provider description');
});

test('disabled, removed and failed plugins cannot mount through a stale route', () => {
  const bundle = {name:'test', installed:true, enabled:true};
  const row = {moduleName:'test', enabled:true, fiberPhase:'active'};
  const store = {management:{plugins:()=>[row], bundles:()=>[bundle]}} as unknown as DshStore;
  expect(isPluginInstalled(store, 'test')).toBe(true);
  Object.assign(bundle, {incompatible:true});
  expect(isPluginInstalled(store, 'test')).toBe(false);
  Object.assign(bundle, {incompatible:false});
  bundle.enabled = false;
  expect(isPluginInstalled(store, 'test')).toBe(false);
  bundle.enabled = true;
  row.fiberPhase = 'failed';
  expect(isPluginInstalled(store, 'test')).toBe(false);
  row.fiberPhase = 'active';
  bundle.installed = false;
  expect(isPluginInstalled(store, 'test')).toBe(false);
  Object.assign(bundle, {availability: 'installation'});
  expect(isPluginInstalled(store, 'test')).toBe(true);
  Object.assign(bundle, {availability: 'missing'});
  expect(isPluginInstalled(store, 'test')).toBe(false);
});
