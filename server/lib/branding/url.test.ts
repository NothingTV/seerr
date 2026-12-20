import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { brandingUrl } from './url';

describe('brandingUrl', () => {
  it('returns the plain route without branding', () => {
    assert.equal(brandingUrl('logo-full'), '/branding/logo-full');
    assert.equal(brandingUrl('logo-full', {}), '/branding/logo-full');
  });

  it('appends the logo version', () => {
    assert.equal(
      brandingUrl('logo-full', { logoFull: 'abc' }),
      '/branding/logo-full?v=abc'
    );
    assert.equal(
      brandingUrl('logo-stacked', { logoStacked: 'def' }),
      '/branding/logo-stacked?v=def'
    );
  });

  it('uses the icon version for every icon variant', () => {
    assert.equal(
      brandingUrl('icon-32', { icon: 'x' }),
      '/branding/icon-32?v=x'
    );
    assert.equal(
      brandingUrl('icon-login', { icon: 'x' }),
      '/branding/icon-login?v=x'
    );
  });

  it('ignores versions of other assets', () => {
    assert.equal(
      brandingUrl('logo-full', { logoStacked: 'a', icon: 'b' }),
      '/branding/logo-full'
    );
  });
});
