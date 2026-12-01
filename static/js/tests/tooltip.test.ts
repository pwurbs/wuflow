import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { tooltipPosition, showTooltip, hideTooltip, setupTooltips } from '../components/tooltip.ts';

const WINDOW_WIDTH = 1000;
const SIZE = { width: 100, height: 20 };
const GAP = 6;

describe('tooltipPosition', () => {
  it('places the tooltip above the element, centred on it', () => {
    const target = { top: 200, bottom: 220, left: 400, width: 40 };
    expect(tooltipPosition(target, SIZE, WINDOW_WIDTH, GAP)).toEqual({ left: 370, top: 174 });
  });

  it('places it below the element when there is no room above', () => {
    const target = { top: 10, bottom: 30, left: 400, width: 40 };
    expect(tooltipPosition(target, SIZE, WINDOW_WIDTH, GAP).top).toBe(36);
  });

  it('keeps it inside the window at the left edge', () => {
    const target = { top: 200, bottom: 220, left: 0, width: 20 };
    expect(tooltipPosition(target, SIZE, WINDOW_WIDTH, GAP).left).toBe(4);
  });

  it('keeps it inside the window at the right edge', () => {
    const target = { top: 200, bottom: 220, left: 980, width: 20 };
    expect(tooltipPosition(target, SIZE, WINDOW_WIDTH, GAP).left).toBe(WINDOW_WIDTH - SIZE.width - 4);
  });
});

// The mouse moves onto el. Only a mouse shows the tooltip.
function hover(el: Element, pointerType = 'mouse') {
  el.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType }));
}

describe('quick tooltip', () => {
  let host: HTMLElement;
  const tooltip = () => document.getElementById('quick-tooltip');
  const isVisible = () => tooltip()?.classList.contains('quick-tooltip--visible') ?? false;

  beforeAll(() => {
    setupTooltips();
  });

  beforeEach(() => {
    host = document.createElement('button');
    host.dataset.tooltip = 'Edit Project';
    document.body.appendChild(host);
  });

  afterEach(() => {
    hideTooltip();
    host.remove();
  });

  it('shows the data-tooltip text of the element under the mouse and links it for screen readers', () => {
    hover(host);
    expect(tooltip()?.textContent).toBe('Edit Project');
    expect(tooltip()?.classList.contains('quick-tooltip--visible')).toBe(true);
    expect(tooltip()?.getAttribute('role')).toBe('tooltip');
    expect(host.getAttribute('aria-describedby')).toBe('quick-tooltip');
  });

  it('shows it also when the mouse is over a child of the element', () => {
    const icon = document.createElement('span');
    host.appendChild(icon);
    hover(icon);
    expect(tooltip()?.classList.contains('quick-tooltip--visible')).toBe(true);
  });

  it('hides it when the mouse moves to an element without a tooltip', () => {
    hover(host);
    hover(document.body);
    expect(tooltip()?.classList.contains('quick-tooltip--visible')).toBe(false);
    expect(host.hasAttribute('aria-describedby')).toBe(false);
  });

  it.each([
    ['the mouse leaves the window', () => document.dispatchEvent(new PointerEvent('pointerout', { pointerType: 'mouse', relatedTarget: null }))],
    ['a page area scrolls', () => document.body.dispatchEvent(new Event('scroll'))],
    ['a click starts', () => host.dispatchEvent(new Event('pointerdown', { bubbles: true }))],
    ['a key is pressed, e.g. Escape closing a dialog', () => host.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))],
  ])('hides it when %s', (_case, act) => {
    hover(host);
    act();
    expect(tooltip()?.classList.contains('quick-tooltip--visible')).toBe(false);
  });

  it('moves to the next element, which alone keeps the screen reader link', () => {
    const other = document.createElement('button');
    other.dataset.tooltip = 'View Details';
    document.body.appendChild(other);
    hover(host);
    hover(other);
    expect(tooltip()?.textContent).toBe('View Details');
    expect(host.hasAttribute('aria-describedby')).toBe(false);
    expect(other.getAttribute('aria-describedby')).toBe('quick-tooltip');
    other.remove();
  });

  it('shows the content of a template child instead of the text, as a copy', () => {
    host.dataset.tooltip = '';
    const template = document.createElement('template');
    template.innerHTML = '<ul><li>First task</li><li>Second task</li></ul>';
    host.appendChild(template);
    hover(host);
    expect(tooltip()?.querySelectorAll('li')).toHaveLength(2);
    expect(tooltip()?.textContent).toBe('First taskSecond task');
    expect(template.content.querySelectorAll('li')).toHaveLength(2);
  });

  it.each(['touch', 'pen'])('shows nothing for a %s, which would leave it on screen after the tap', (pointerType) => {
    hover(host, pointerType);
    expect(isVisible()).toBe(false);
    expect(host.hasAttribute('aria-describedby')).toBe(false);
  });

  it('shows nothing for an element whose text is not loaded yet', () => {
    host.dataset.tooltip = '';
    showTooltip(host);
    expect(host.hasAttribute('aria-describedby')).toBe(false);
  });
});
