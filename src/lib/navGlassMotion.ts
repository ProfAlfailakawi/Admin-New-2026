// Presentation only: position the desktop lens and lift the phone bar above keyboards.
const activeButton = (nav: HTMLElement) => nav.querySelector<HTMLElement>(
  'button.text-amber-300, button.bg-white.text-secondary, button[aria-current="page"]',
);

function attachLens(nav: HTMLElement) {
  let preview: HTMLElement | null = null;
  let frame = 0;
  const place = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const button = preview || activeButton(nav);
      if (!button) { delete nav.dataset.glassLens; return; }
      const box = button.getBoundingClientRect();
      const parent = nav.getBoundingClientRect();
      nav.style.setProperty('--lens-x', `${box.left - parent.left + nav.scrollLeft}px`);
      nav.style.setProperty('--lens-y', `${box.top - parent.top + nav.scrollTop}px`);
      nav.style.setProperty('--lens-w', `${box.width}px`);
      nav.style.setProperty('--lens-h', `${box.height}px`);
      nav.dataset.glassLens = 'ready';
    });
  };
  const previewButton = (event: Event) => {
    const target = event.target;
    if (target instanceof Element) {
      preview = target.closest<HTMLElement>('button');
      place();
    }
  };
  const clear = () => { preview = null; place(); };
  nav.addEventListener('pointerover', previewButton);
  nav.addEventListener('pointerleave', clear);
  nav.addEventListener('focusin', previewButton);
  nav.addEventListener('focusout', clear);
  const observer = new MutationObserver(place);
  observer.observe(nav, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'aria-current'] });
  const size = new ResizeObserver(place);
  size.observe(nav);
  place();
  return () => {
    observer.disconnect(); size.disconnect(); cancelAnimationFrame(frame);
    nav.removeEventListener('pointerover', previewButton);
    nav.removeEventListener('pointerleave', clear);
    nav.removeEventListener('focusin', previewButton);
    nav.removeEventListener('focusout', clear);
  };
}

export function installNavGlassMotion() {
  let current: HTMLElement | null = null;
  let detach: (() => void) | undefined;
  const sync = () => {
    const nav = document.querySelector<HTMLElement>('.bp-sidebar > nav');
    if (nav !== current) {
      detach?.(); current = nav;
      detach = nav ? attachLens(nav) : undefined;
    }
  };
  new MutationObserver(sync).observe(document.body, { childList: true, subtree: true });
  sync();
  const viewport = window.visualViewport;
  if (viewport) {
    let fullHeight = viewport.height;
    let width = viewport.width;
    const keyboard = () => {
      const editing = document.activeElement?.matches('input, textarea, [contenteditable="true"]');
      if (Math.abs(viewport.width - width) > 80) {
        width = viewport.width; fullHeight = viewport.height;
      }
      if (!editing) fullHeight = Math.max(fullHeight, viewport.height);
      const reduced = Math.max(fullHeight - viewport.height, window.innerHeight - viewport.height);
      document.documentElement.toggleAttribute('data-nav-keyboard', Boolean(editing && reduced > 120));
    };
    viewport.addEventListener('resize', keyboard);
    document.addEventListener('focusin', keyboard);
    document.addEventListener('focusout', () => requestAnimationFrame(keyboard));
  }
}
