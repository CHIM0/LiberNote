import { injectScript } from 'wxt/utils/inject-script';
import { selectorFor } from './anchor-service';

type ScreenshotResponse = {
  id: string;
  data?: string;
  error?: string;
};

let injection: Promise<unknown> | undefined;

export async function captureScreenshot(target: Element | Range): Promise<string | undefined> {
  const element = target instanceof Range ? target.commonAncestorContainer.parentElement : target;
  if (element === null) return undefined;
  injection ??= injectScript('/screenshot.js');
  await injection;

  const id = crypto.randomUUID();
  return new Promise<string>((resolve, reject) => {
    const timeout = window.setTimeout(() => {
      window.removeEventListener('libernote:screenshot-response', onResponse);
      reject(new Error('Screenshot timed out'));
    }, 15_000);
    const onResponse = (event: Event) => {
      const response = (event as CustomEvent<ScreenshotResponse>).detail;
      if (response.id !== id) return;
      window.clearTimeout(timeout);
      window.removeEventListener('libernote:screenshot-response', onResponse);
      if (response.error !== undefined) reject(new Error(response.error));
      else resolve(response.data ?? '');
    };
    window.addEventListener('libernote:screenshot-response', onResponse);
    window.dispatchEvent(
      new CustomEvent('libernote:screenshot-request', {
        detail: { id, selector: selectorFor(element) },
      }),
    );
  });
}
