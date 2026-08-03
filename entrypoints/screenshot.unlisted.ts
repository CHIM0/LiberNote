import html2canvas from 'html2canvas';

type ScreenshotRequest = {
  id: string;
  selector: string;
};

export default defineUnlistedScript(() => {
  window.addEventListener('libernote:screenshot-request', (event) => {
    const request = (event as CustomEvent<ScreenshotRequest>).detail;
    void capture(request);
  });
});

async function capture(request: ScreenshotRequest): Promise<void> {
  try {
    const element = document.querySelector<HTMLElement>(request.selector);
    if (element === null) throw new Error('Selected element no longer exists');
    const canvas = await html2canvas(element, {
      backgroundColor: null,
      logging: false,
      scale: Math.min(window.devicePixelRatio, 2),
    });
    respond({ id: request.id, data: canvas.toDataURL('image/png', 0.85) });
  } catch (error) {
    respond({
      id: request.id,
      error: error instanceof Error ? error.message : 'Screenshot failed',
    });
  }
}

function respond(detail: { id: string; data?: string; error?: string }): void {
  window.dispatchEvent(new CustomEvent('libernote:screenshot-response', { detail }));
}
