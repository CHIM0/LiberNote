import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

afterEach(cleanup);

const cssWithOptionalEscape = CSS as typeof CSS & { escape?: (value: string) => string };
cssWithOptionalEscape.escape ??= (value: string) => value.replaceAll(/[^a-zA-Z0-9_-]/g, '\\$&');
