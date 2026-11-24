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
