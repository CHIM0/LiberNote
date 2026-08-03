import { createRoot, type Root } from 'react-dom/client';
import { createShadowRootUi } from 'wxt/utils/content-script-ui/shadow-root';
import { ContentApp } from '../src/content/ContentApp';
import '../src/content/content.scss';

export default defineContentScript({
  matches: ['<all_urls>'],
  runAt: 'document_idle',
  cssInjectionMode: 'ui',
  async main(ctx) {
    const ui = await createShadowRootUi<Root>(ctx, {
      name: 'libernote-ui',
      position: 'overlay',
      anchor: 'body',
      append: 'last',
      zIndex: 2_147_483_640,
      isolateEvents: ['keydown', 'keyup', 'keypress', 'mousedown', 'mouseup', 'click'],
      onMount(container, _shadow, shadowHost) {
        const root = createRoot(container);
        root.render(<ContentApp shadowHost={shadowHost} />);
        return root;
      },
      onRemove(root) {
        root?.unmount();
      },
    });
    ui.mount();
    ctx.onInvalidated(() => ui.remove());
  },
});
