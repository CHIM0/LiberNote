import { describe, expect, it } from 'vitest';
import config from '../wxt.config';

describe('extension manifest interface', () => {
  it('keeps the Chrome MV3 permission boundary and has no popup', () => {
    const manifest = config.manifest;
    expect(config.manifestVersion).toBe(3);
    expect(manifest).not.toBeTypeOf('function');
    expect(manifest).toMatchObject({
      permissions: ['storage', 'tabs', 'downloads'],
    });
    expect(manifest).toHaveProperty('action.default_icon');
    expect(manifest).not.toHaveProperty('action.default_popup');
  });
});
