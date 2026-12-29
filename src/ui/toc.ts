// Jump links to the page's sections: a sidebar on wide screens, a sticky strip on
// narrow ones. Buttons rather than #links, because the URL hash holds the plan.
import { $ } from './dom';

interface Item { button: HTMLButtonElement; target: HTMLElement }

/** Space left between the sticky bars and the section jumped to. */
const GAP = 12;

export function mountToc(): void {
  const nav = $('toc'), controls = document.querySelector<HTMLElement>('.controls')!;
  const items: Item[] = [...nav.querySelectorAll<HTMLButtonElement>('button[data-to]')].map((button) => {
    const h = $(button.dataset.to!);
    // Sections scroll to their card's edge, subsections to their heading.
    return { button, target: h.tagName === 'H3' ? h : h.closest<HTMLElement>('.card, section') ?? h };
  });
  const strip = () => getComputedStyle(nav).flexDirection === 'row';
  /** Height covered by whatever is stuck to the top of the window. */
  const covered = () => (strip() ? nav.offsetHeight : 0) + (getComputedStyle(controls).position === 'sticky' ? controls.offsetHeight + 8 : 0) + GAP;

  let jumping = false, timer = 0, queued = false;
  function mark(current: Item | undefined) {
    for (const x of items) {
      if (x === current) x.button.setAttribute('aria-current', 'true');
      else x.button.removeAttribute('aria-current');
    }
    if (!current || !strip()) return;
    const b = current.button, list = nav;
    if (b.offsetLeft < list.scrollLeft + 24 || b.offsetLeft + b.offsetWidth > list.scrollLeft + list.clientWidth - 24) {
      list.scrollLeft = b.offsetLeft - (list.clientWidth - b.offsetWidth) / 2;
    }
  }
  /** Hide links to parts that aren't shown, and mark the last section to pass the top. */
  function refresh() {
    queued = false;
    const line = covered() + 48; // a section counts once its heading is near the top
    let current: Item | undefined, shown: Item | undefined;
    for (const x of items) {
      const r = x.target.getClientRects()[0];
      x.button.hidden = !r;
      if (!r) continue;
      shown = x;
      if (!current || r.top <= line) current = x;
    }
    if (jumping) return;
    // At the end of the page the last sections can't reach the top.
    if (scrollY > 0 && scrollY + innerHeight >= document.documentElement.scrollHeight - 2) current = shown;
    mark(current);
  }
  const queue = () => { if (!queued) { queued = true; requestAnimationFrame(refresh); } };
  const land = () => { jumping = false; };

  for (const x of items) {
    x.button.addEventListener('click', () => {
      const h = $(x.button.dataset.to!), box = h.closest('details');
      if (box) box.open = true;
      jumping = true;
      mark(x);
      const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
      scrollTo({ top: x.target.getBoundingClientRect().top + scrollY - covered(), behavior: still ? 'auto' : 'smooth' });
      h.tabIndex = -1;
      h.focus({ preventScroll: true });
      clearTimeout(timer);
      timer = window.setTimeout(land, 1500); // where scrollend isn't supported, or nothing had to scroll
    });
  }
  // The last frame's scroll event is queued before scrollend, so keep the clicked link until the next scroll.
  addEventListener('scrollend', () => { clearTimeout(timer); requestAnimationFrame(() => requestAnimationFrame(land)); });
  addEventListener('scroll', queue, { passive: true });
  new ResizeObserver(queue).observe($('sections'));
  refresh();
}
