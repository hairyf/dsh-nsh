import test from 'node:test';
import assert from 'node:assert/strict';
import { isPluginInstalled } from "../../../../../client/inject/activation.ts";
import { pluginActivationIssue } from "../../../../../client/inject/diagnostics.ts";
import { dsBotMeta } from "../../meta.ts";
import { modeInventory } from "../../shared/mode-inventory.ts";

function available({ bundles, plugins }) {
  const management = { bundles: () => bundles, plugins: () => plugins };
  return isPluginInstalled({ management }, dsBotMeta.packageName, dsBotMeta.hostRowId);
}

for (const installed of [false, true]) test(`profile dependency ${installed}: resolve the live main entry`, () => {
  const inventory = modeInventory(true, installed);
  inventory.plugins[0].moduleName = 'file:///packages/ds-bot/dist/index.js';
  assert.equal(available(inventory), true);
  inventory.bundles[0].enabled = false;
  assert.equal(available(inventory), false, 'disabled despite stale live list');
});

test('secondary entries and stale main entries cannot activate the mode', () => {
  const inventory = modeInventory(true, true);
  inventory.plugins[0].entryId = 'previous';
  assert.equal(available(inventory), false);
  inventory.plugins.shift();
  assert.equal(available(inventory), false);
  delete inventory.bundles[0].rows[0].entryId;
  assert.equal(available(inventory), false);
  inventory.bundles[0].rows.shift();
  assert.equal(available(inventory), false);
});

test('requires an enabled, active main fiber', () => {
  const inventory = modeInventory(true, true);
  const host = inventory.plugins[0];
  host.enabled = false;
  assert.equal(available(inventory), false);
  host.enabled = true;
  for (const phase of [undefined, 'pending', 'failed', 'inactive', 'disposed']) {
    host.fiberPhase = phase;
    assert.equal(available(inventory), false);
  }
});

test('missing or errored bundle cannot promote stale host', () => {
  const inventory = modeInventory(true, true);
  inventory.bundles[0].error = { code: 'load-failed' };
  assert.equal(available(inventory), false);
  delete inventory.bundles[0].error;
  inventory.bundles[0].availability = 'missing';
  assert.equal(available(inventory), false);
});

test('standalone host requires an exact module match', () => {
  const inventory = modeInventory(true);
  inventory.bundles = [];
  assert.equal(available(inventory), true);
  inventory.plugins.shift();
  assert.equal(available(inventory), false);
});

test('real Host export conflict explains failure without accepting auxiliary entries', () => {
  const inventory = modeInventory(true, true);
  const { bundles, plugins } = inventory;
  const management = { bundles: () => bundles, plugins: () => plugins };
  const host = plugins.find(row => row.entryId === 'include:bot');
  host.fiberPhase = 'failed';
  host.diagnostic = "The requested module '@deepseek-ai/dsh-llm' does not provide an export named 'assertNever'";
  assert.equal(available(inventory), false);
  assert.equal(pluginActivationIssue({ management }, dsBotMeta, true), 'dsh-llm 缺少 assertNever');
  assert.match(pluginActivationIssue({ management }, dsBotMeta, true, true), /重启 DSH/);
  assert.match(pluginActivationIssue({ management }, dsBotMeta, false), /dsh-llm lacks assertNever/);
  host.diagnostic = 'unexpected private diagnostic';
  assert.doesNotMatch(pluginActivationIssue({ management }, dsBotMeta, false), /private/);
  host.fiberPhase = 'active';
  assert.equal(available(inventory), true);
});
