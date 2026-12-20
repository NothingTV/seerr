import Settings, { getSettings } from '@server/lib/settings';
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';

afterEach(() => {
  getSettings().branding = {};
  getSettings().announcement = { message: '' };
});

describe('branding and announcement settings', () => {
  it('defaults to empty branding and empty announcement', () => {
    const settings = new Settings();
    assert.deepStrictEqual(settings.branding, {});
    assert.deepStrictEqual(settings.announcement, { message: '' });
  });

  it('applies defaults when an older settings file lacks the keys', () => {
    const settings = new Settings({
      main: { applicationTitle: 'Old' },
    } as never);
    assert.deepStrictEqual(settings.branding, {});
    assert.deepStrictEqual(settings.announcement, { message: '' });
  });

  it('keeps stored branding when loading a settings file', () => {
    const settings = new Settings({
      branding: { accentColor: '#112233' },
      announcement: { message: 'hello' },
    } as never);
    assert.deepStrictEqual(settings.branding, { accentColor: '#112233' });
    assert.deepStrictEqual(settings.announcement, { message: 'hello' });
  });

  it('exposes branding but never the announcement in public settings', () => {
    const settings = getSettings();
    settings.branding = { logoFull: 'logo-full.svg', accentColor: '#112233' };
    settings.announcement = { message: 'secret-announcement-text' };

    const pub = settings.fullPublicSettings;
    assert.deepStrictEqual(pub.branding, settings.branding);
    assert.ok(!('announcement' in pub));
    assert.ok(!JSON.stringify(pub).includes('secret-announcement-text'));
  });
});
