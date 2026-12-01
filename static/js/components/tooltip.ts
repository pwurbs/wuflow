// Quick tooltip (docs/frontend.md "Style Structure"): the data-tooltip content of the element under
// the mouse, shown in one element on the body, so no scrolling area can clip it.

// Closest distance of the tooltip to the window edge, in px.
const EDGE_MARGIN = 4;

let tooltip: HTMLElement | null = null;
let host: HTMLElement | null = null;

function tooltipElement(): HTMLElement {
  if (!tooltip) {
    tooltip = document.createElement('div');
    tooltip.id = 'quick-tooltip';
    tooltip.className = 'quick-tooltip';
    tooltip.setAttribute('role', 'tooltip');
    document.body.appendChild(tooltip);
  }
  return tooltip;
}

// Above the element and centred on it, below it if there is no room above. Always inside the window.
export function tooltipPosition(
  target: { top: number; bottom: number; left: number; width: number },
  size: { width: number; height: number },
  windowWidth: number,
  gap: number,
): { left: number; top: number } {
  const above = target.top - gap - size.height;
  const top = above >= EDGE_MARGIN ? above : target.bottom + gap;
  const centred = target.left + target.width / 2 - size.width / 2;
  const left = Math.max(EDGE_MARGIN, Math.min(centred, windowWidth - size.width - EDGE_MARGIN));
  return { left, top };
}

// A direct <template> child gives structured content, such as the open tasks of a card. Otherwise
// the data-tooltip text.
function tooltipContent(el: HTMLElement): Node | null {
  const template = el.querySelector(':scope > template');
  if (template instanceof HTMLTemplateElement) return template.content.cloneNode(true);
  return el.dataset.tooltip ? document.createTextNode(el.dataset.tooltip) : null;
}

// Shows the tooltip of el, if it has content. Also for a text set while the mouse is on el.
export function showTooltip(el: HTMLElement) {
  const content = tooltipContent(el);
  if (!content) return;
  const tip = tooltipElement();
  host?.removeAttribute('aria-describedby');
  host = el;
  tip.replaceChildren(content);
  const gap = Number.parseFloat(getComputedStyle(tip).getPropertyValue('--tooltip-gap')) || 0;
  const { left, top } = tooltipPosition(el.getBoundingClientRect(), tip.getBoundingClientRect(), window.innerWidth, gap);
  tip.style.left = `${left}px`;
  tip.style.top = `${top}px`;
  tip.classList.add('quick-tooltip--visible');
  el.setAttribute('aria-describedby', tip.id);
}

export function hideTooltip() {
  if (!host) return;
  host.removeAttribute('aria-describedby');
  host = null;
  tooltip?.classList.remove('quick-tooltip--visible');
}

function tooltipHostOf(target: EventTarget | null): HTMLElement | null {
  const el = target instanceof Element ? target.closest('[data-tooltip]') : null;
  return el instanceof HTMLElement ? el : null;
}

// Call once at app start. Only a mouse shows it: a tap would show it after the tap and leave it there.
export function setupTooltips() {
  document.addEventListener('pointerover', (e) => {
    if (e.pointerType !== 'mouse') return;
    const el = tooltipHostOf(e.target);
    if (el === host) return;
    if (el) showTooltip(el);
    else hideTooltip();
  });
  document.addEventListener('pointerout', (e) => {
    if (e.relatedTarget === null) hideTooltip(); // the mouse left the window
  });
  // Scrolling moves the element away from the tooltip, a click or a key (Escape closing a dialog)
  // usually changes the view.
  document.addEventListener('scroll', hideTooltip, { capture: true, passive: true });
  document.addEventListener('pointerdown', hideTooltip, { capture: true });
  document.addEventListener('keydown', hideTooltip, { capture: true });
}
