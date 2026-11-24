import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const portal = readFileSync('src/accounts/accounts.css', 'utf8');
const landing = readFileSync('src/expert-landing/landing.css', 'utf8');
const escape = (text: string): string => text.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&');
const rule = (css: string, selector: string): string => {
  const match = new RegExp(String.raw`(?:^|\n)` + escape(selector) + String.raw`\s*\{([^}]*)\}`).exec(css);
  if (!match) throw new Error(`rule not found: ${selector}`);
  return match[1]!;
};
const declared = (css: string, selector: string, property: string): string => {
  const value = new RegExp(String.raw`(?:^|[;\s])` + property + String.raw`:\s*([^;]+?)\s*(?:;|$)`).exec(rule(css, selector))?.[1];
  if (!value) throw new Error(`${property} not declared in ${selector}`);
  return value;
};
const token = (name: string): string => {
  const value = new RegExp(`${name}:\\s*([^;]+);`).exec(portal)?.[1];
  if (!value) throw new Error(`token not defined: ${name}`);
  return value.trim();
};

describe('portal soft borders (PRD-26 M26.4)', () => {
  it('defines the edge tokens with the values of the landing buttons', () => {
    const landingBorder = /border: 1px solid (rgb\([^)]*\))/.exec(rule(landing, '.button'))?.[1];
    expect(token('--edge')).toBe(landingBorder);
    expect(token('--edge-green')).toBe(declared(landing, '.button-secondary', 'border-color'));
    expect(token('--edge-warn')).toBe('rgb(138 90 0 / .45)');
  });

  it('draws no leading circle on a chip or a badge', () => {
    expect(portal).not.toMatch(/\.(chip|badge)[^{,]*::before/);
  });

  it('gives the secondary button green text and the soft green border', () => {
    const secondary = rule(portal, '.button.secondary');
    expect(secondary).toContain('color: var(--link)');
    expect(secondary).toContain('border-color: var(--edge-green)');
  });
});

describe('history styles (PRD-26 M26.5)', () => {
  it('defines the neutral chip with the soft border, the muted text and no circle, and the tokens the history needs', () => {
    const neutral = rule(portal, '.chip.neutral');
    expect(neutral).toContain('border-color: var(--edge)');
    expect(neutral).toContain('color: var(--muted)');
    expect(portal).not.toMatch(/\.chip\.neutral[^{,]*::(before|after)/);
    expect(token('--ok-line')).toBe('#c3d9c1');
    expect(token('--err-bg')).toBe('#f7e4e2');
  });

  it('gives every column of a list row a fixed width and the chip column room for the longest chip', () => {
    expect(declared(portal, '.hist-row', 'grid-template-columns')).toBe('64px minmax(0, 1fr) 84px 152px 14px');
    expect(declared(portal, '.hist-title', 'white-space')).toBe('nowrap');
    expect(declared(portal, '.hist-title', 'text-overflow')).toBe('ellipsis');
  });

  it('fills the useful height of the window with the session, never below 480 px, and scrolls only the conversation', () => {
    expect(declared(portal, '.hist-session', 'height')).toBe('max(480px, calc(100dvh - var(--hist-top, 72px) - 20px))');
    expect(declared(portal, '.hist-chat', 'overflow-y')).toBe('auto');
    expect(declared(portal, '.hist-chat', 'min-height')).toBe('0');
  });

  it('anchors the conversation so its visually hidden labels do not stretch the document below the footer', () => {
    expect(declared(portal, '.hist-chat', 'position')).toBe('relative');
  });

  it('gives the link of the missing session a 44 px target', () => {
    expect(declared(portal, '.hist-back', 'min-height')).toBe('44px');
  });

  it('keeps white text on the filled history controls and a 44 px target on every control', () => {
    for (const selector of ['.hist-filter[aria-current]', '.hist-num[aria-current]', '.hist-chipbtn[aria-pressed="true"]']) expect(declared(portal, selector, 'color')).toBe('#fff');
    for (const selector of ['.hist-filter', '.hist-step, .hist-num', '.hist-chipbtn', '.hist-more']) expect(declared(portal, selector, 'min-height')).toBe('44px');
  });

  it('draws the bars without an inline style: the colours come from classes and the hatch from a pattern', () => {
    expect(declared(portal, '.hist-bar .met', 'fill')).toBe('var(--button-fill)');
    expect(declared(portal, '.hist-bar .not_met', 'fill')).toBe('var(--error)');
    expect(declared(portal, '.hist-bar .hatch-a', 'fill')).toBe('var(--warn)');
  });
});
