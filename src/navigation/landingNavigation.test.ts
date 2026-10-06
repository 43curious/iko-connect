import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { afterEach, expect, it, vi } from 'vitest';

const page = readFileSync(new URL('../pages/index.astro', import.meta.url), 'utf8');
const script = ts.transpileModule(page.match(/<script>([\s\S]*?)<\/script>/)![1], {
  compilerOptions: { target: ts.ScriptTarget.ES2022 },
}).outputText;

const setup = (hash = '', scrollY = 0, sectionTops = [1000, 2000, 3000]) => {
  vi.useFakeTimers();
  const listeners = new Map<string, () => void>();
  const nav = page.match(/<nav aria-label="Main navigation">([\s\S]*?)<\/nav>/)![1];
  const links = [...nav.matchAll(/href="(#[^"]+)"/g)].map(([, hash]) => {
    const attributes = new Map<string, string>();
    let click: (event: object) => void;
    return {
      hash, attributes,
      setAttribute: (key: string, value: string) => attributes.set(key, value),
      removeAttribute: (key: string) => attributes.delete(key),
      addEventListener: (_type: string, listener: typeof click) => { click = listener; },
      click: (modifiers = {}) => click({ button: 0, ...modifiers }),
    };
  });
  const window = { location: { hash }, scrollY, innerHeight: 800, setTimeout, clearTimeout,
    addEventListener: (type: string, listener: () => void) => listeners.set(type, listener) };
  const sections = links.map((link, i) => ({ id: link.hash.slice(1), getBoundingClientRect: () => ({ top: sectionTops[i] - window.scrollY }) }));
  const document = { documentElement: { scrollHeight: 3600 }, querySelectorAll: () => links, getElementById: (id: string) => sections.find(section => section.id === id) };
  runInNewContext(script, { window, document, getComputedStyle: () => ({ scrollPaddingTop: '110px' }) });
  return { window, links, emit: (type: string) => listeners.get(type)!(),
    current: () => links.filter(link => link.attributes.get('aria-current') === 'location').map(link => link.hash) };
};
afterEach(() => vi.useRealTimers());

it('selects the clicked link immediately without flickering during smooth scrolling', () => {
  const navigation = setup('', 1000);
  expect(navigation.current()).toEqual(['#workflow']);
  navigation.links[1].click();
  expect(navigation.current()).toEqual(['#features']);
  navigation.window.location.hash = '#features';
  navigation.emit('hashchange');
  navigation.window.scrollY = 1300;
  navigation.emit('scroll');
  vi.advanceTimersByTime(100);
  expect(navigation.current()).toEqual(['#features']);
  navigation.window.scrollY = 1890;
  navigation.emit('scroll');
  vi.advanceTimersByTime(150);
  expect(navigation.current()).toEqual(['#features']);
  expect(readFileSync(new URL('../styles/landing.css', import.meta.url), 'utf8')).toContain('.site-header nav a[aria-current="location"]');
});

it('follows manual scrolling, resize, and the last section when its anchor cannot reach the header', () => {
  const navigation = setup();
  expect(navigation.current()).toEqual([]);
  navigation.window.scrollY = 1890;
  navigation.emit('scroll');
  vi.advanceTimersByTime(150);
  expect(navigation.current()).toEqual(['#features']);
  navigation.window.scrollY = 2800;
  navigation.emit('scroll');
  vi.advanceTimersByTime(150);
  expect(navigation.current()).toEqual(['#deliver']);
  navigation.window.scrollY = 0;
  navigation.emit('resize');
  vi.advanceTimersByTime(150);
  expect(navigation.current()).toEqual([]);
});

it('keeps the clicked section selected when several anchors clamp to the page bottom', () => {
  const navigation = setup('#features', 2800, [3100, 3300, 3400]);
  navigation.emit('scroll');
  vi.advanceTimersByTime(150);
  expect(navigation.current()).toEqual(['#features']);
  navigation.links[0].click();
  navigation.window.location.hash = '#workflow';
  navigation.emit('scroll');
  vi.advanceTimersByTime(150);
  expect(navigation.current()).toEqual(['#workflow']);
  navigation.window.scrollY = 0;
  navigation.emit('scroll');
  vi.advanceTimersByTime(150);
  expect(navigation.current()).toEqual([]);
});

it('handles deep links and history navigation without changing selection for modified clicks', () => {
  const navigation = setup('#deliver');
  expect(navigation.current()).toEqual(['#deliver']);
  navigation.links[0].click({ ctrlKey: true });
  expect(navigation.current()).toEqual(['#deliver']);
  navigation.links[0].click({ metaKey: true });
  expect(navigation.current()).toEqual(['#deliver']);
  navigation.window.location.hash = '#workflow';
  navigation.emit('hashchange');
  expect(navigation.current()).toEqual(['#workflow']);
  navigation.window.location.hash = '#top';
  navigation.emit('hashchange');
  expect(navigation.current()).toEqual([]);
});
