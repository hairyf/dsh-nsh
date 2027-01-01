import { expect, open, test } from 'nsh/test';

for (const [platform,width,colorScheme] of [['windows',1280,'light'],['windows',899,'light'],['windows',500,'dark'],['android',390,'light']] as const)
  test(`${platform} ${width}: shared settings and plugin configuration preserve the mode draft`, async () => {
    const app = await open('./mode-plugins.fixture.tsx',{platform,width,height:840,colorScheme,reducedMotion:true});
    const compact = platform !== 'windows' || width < 900;
    const entry = compact ? 'id:settings-entry-sample-mode-options' : 'id:settings-nav-sample-mode-options';
    const first = compact ? 'id:app-settings-page' : 'id:app-settings-display-page';
    const back = compact ? 'id:compact-page-back' : 'id:settings-back-to-app';
    await app.press('id:ready');
    await app.waitFor('id:app-composer-input');
    await app.type('id:app-composer-input','Classic draft');
    if (compact) await app.press('id:chat-open-drawer');
    await app.waitFor('id:mode-switch');
    await app.press('id:mode-switch');
    await app.waitFor('id:sample-draft');
    await app.type('id:sample-draft','Mode draft');
    if (!compact) {
      await app.waitFor('id:dsh-nsh-sidebar >> id:sample-sidebar');
      await app.press('id:app-nav-devices');
      await app.waitFor('id:app-main-surface >> id:app-devices-page');
      expect(app.count('id:desktop-fold')).toBe(1);
      expect(app.shows('id:app-nav-plugins')).toBe(false);
      await app.keyboard.press('escape');
      await app.waitFor('id:sample-draft');
      expect(app.value('id:sample-draft')).toBe('Mode draft');
    }
    for (const action of ['back','escape'] as const) {
      await app.press('id:sample-open');
      await app.waitFor(first);
      expect(app.count('id:app-main-surface')).toBe(1);
      expect(app.count('id:desktop-fold')).toBe(compact ? 0 : 1);
      expect(app.shows('id:app-nav-plugins')).toBe(false);
      expect(app.shows('id:plugins-page')).toBe(false);
      if (compact && action === 'back') {
        await app.type('id:settings-search','Git');
        await app.press('id:settings-entry-git');
        await app.waitFor('id:app-main-surface >> id:app-git-page');
        const header = app.layout(back)!;
        expect(app.layout('id:app-git-page')!.y >= header.y + header.height - 1).toBe(true);
        await app.press(back);
        await app.waitFor(first);
      }
      if (compact) await app.type('id:settings-search','sample-mode');
      await app.press(entry);
      await app.waitFor('id:sample-options');
      if (compact) await app.press(back);
      if (action === 'escape') await app.keyboard.press('escape');
      else await app.press(back);
      await app.waitFor('id:sample-draft');
      expect(app.value('id:sample-draft')).toBe('Mode draft');
    }
    await app.press("id:sample-plugins");
    await app.waitFor("id:mode-sidebar-content >> id:plugins-page");
    if (!compact) expect(app.shows("id:sample-sidebar")).toBe(true);
    await app.press("id:plugins-tab-installed");
    await app.press("id:plugin-item-sample-mode");
    await app.press("id:plugin-details-settings");
    await app.waitFor("id:sample-configuration-back");
    expect(app.shows("id:compact-page-back")).toBe(false);
    await app.press("id:sample-configuration-back");
    await app.press("id:plugin-details-back");
    await app.waitFor("id:plugins-page");
    if (compact) await app.press("id:compact-page-back");
    else await app.keyboard.press("escape");
    await app.waitFor("id:sample-draft");
    expect(app.value("id:sample-draft")).toBe("Mode draft");
    await app.press("id:sample-classic");
    await app.waitFor("id:app-composer-input");
    expect(app.value("id:app-composer-input")).toBe("Classic draft");
    if (compact) await app.press("id:chat-open-drawer");
    await app.press("id:app-nav-plugins");
    await app.waitFor("id:plugins-page");
    await app.press("id:plugins-tab-installed");
    const toggle = "id:plugin-enabled-sample-mode";
    await app.press(toggle);
    await app.waitUntil(() => app.accessibility(toggle)?.checked === 'false');
    expect(app.shows('id:plugin-install-sample-mode')).toBe(false);
    if (compact) {
      await app.press('id:compact-page-back');
      await app.press('id:chat-open-drawer');
    }
    await app.waitFor('id:mode-switch',{state:'gone'});
    await app.press('id:app-nav-settings');
    await app.waitFor(first);
    expect(app.shows(entry)).toBe(false);
  });
