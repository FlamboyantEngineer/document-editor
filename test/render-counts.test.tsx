import { fileURLToPath } from 'node:url';
import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { createContext, createElement, memo, useContext, useState } from 'react';
import type { createRoot as CreateRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import { isFields } from '../src/utils/value-guards.js';
import { countCommits, totalDrawn } from './render-counts.js';

// A tree with memoized parts: a counter whose button draws it, a memoized part with fixed props, a
// memoized part that reads the count from a context, one deep below a memo that owns its own state,
// and a plain part that draws with its parent. It makes its elements with the `createElement` it is
// given, so the same components run on each build of React: a development build's elements read
// their owner from the renderer, which the other builds do not provide.
function treeOf(h: typeof createElement) {
  const Count = createContext(0);
  Count.displayName = 'Count';
  function Plain({ count }: { count: number }) {
    return h('p', null, `Plain ${String(count)}`);
  }
  const Fixed = memo(function Fixed({ label }: { label: string }) {
    return h('p', null, label);
  });
  const Reader = memo(function Reader() {
    return h('p', null, `Read ${String(useContext(Count))}`);
  });
  function Toggle() {
    const [on, setOn] = useState(false);
    return h('button', { type: 'button', onClick: () => setOn(!on) }, on ? 'On' : 'Off');
  }
  const Shelf = memo(function Shelf() {
    return h('section', null, h(Toggle));
  });
  return function Tree() {
    const [count, setCount] = useState(0);
    return h(
      Count,
      { value: count },
      h('button', { type: 'button', onClick: () => setCount(count + 1) }, 'Add'),
      h(Plain, { count }),
      h(Fixed, { label: 'Fixed' }),
      h(Reader),
      h(Shelf),
    );
  };
}

const Tree = treeOf(createElement);

// A build of React the package does not export, by its file.
// A React DOM client build, as its CommonJS module exports it.
interface ReactDomClient {
  readonly createRoot: typeof CreateRoot;
}

// A React build, as its CommonJS module exports it.
interface ReactBuild {
  readonly createElement: typeof createElement;
}

const isReactDomClient = (module: unknown): module is ReactDomClient =>
  isFields(module) && module.createRoot instanceof Function;

const isReact = (module: unknown): module is ReactBuild =>
  isFields(module) && module.createElement instanceof Function;

const builtFile = (file: string) =>
  fileURLToPath(new URL(['..', 'node_modules', file].join('/'), import.meta.url));

// These builds have no `act`: each step waits for React's scheduler to finish its work.
const settled = () =>
  new Promise((resolve) => {
    setTimeout(resolve, 20);
  });

describe('render counts', () => {
  it('DOCE-LABS-2.7 counts the commit and the components a state change drew, not the memoized parts it skipped', async () => {
    const user = userEvent.setup();
    render(<Tree />);
    const counts = await countCommits(() =>
      user.click(screen.getByRole('button', { name: 'Add' })),
    );
    expect(counts.commits).toBe(1);
    expect(counts.drawn).toEqual({ Tree: 1, Plain: 1, Reader: 1 });
    expect(counts.contexts).toEqual({ Count: 1 });
    expect(counts.mounted).toEqual({});
    expect(totalDrawn(counts)).toBe(3);
  });

  it('DOCE-LABS-2.7 counts a part deep in a memoized subtree alone when its own state changes', async () => {
    const user = userEvent.setup();
    render(<Tree />);
    const counts = await countCommits(() =>
      user.click(screen.getByRole('button', { name: 'Off' })),
    );
    expect(counts).toEqual({ commits: 1, drawn: { Toggle: 1 }, mounted: {}, contexts: {} });
  });

  it('DOCE-LABS-2.7 counts components drawn for the first time apart from those drawn again', async () => {
    const counts = await countCommits(() => {
      render(<Tree />);
    });
    expect(counts.commits).toBe(1);
    expect(counts.drawn).toEqual({});
    expect(counts.mounted).toEqual({ Tree: 1, Plain: 1, Fixed: 1, Reader: 1, Shelf: 1, Toggle: 1 });
  });

  it('DOCE-LABS-2.7 counts nothing outside the callback', async () => {
    const user = userEvent.setup();
    render(<Tree />);
    await user.click(screen.getByRole('button', { name: 'Add' }));
    const counts = await countCommits(() => undefined);
    expect(counts).toEqual({ commits: 0, drawn: {}, mounted: {}, contexts: {} });
  });

  // The labs are built with React's production build, or its profile build to profile them; the
  // unit tests run its development build. Each counts the same.
  it.each([
    ['production', 'react-dom-client.production.js'],
    ['profile', 'react-dom-profiling.profiling.js'],
  ])('DOCE-LABS-2.7 counts the same on the %s build of React', async (_build, file) => {
    const client: unknown = await import(builtFile(`react-dom/cjs/${file}`));
    const production: unknown = await import(builtFile('react/cjs/react.production.js'));
    if (!isReactDomClient(client)) throw new TypeError(`${file} is no React DOM client`);
    if (!isReact(production)) throw new TypeError("React's production build is no React");
    const { createRoot } = client;
    const BuildTree = treeOf(production.createElement);
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
      const mounted = await countCommits(async () => {
        root.render(production.createElement(BuildTree));
        await settled();
      });
      expect(mounted.commits).toBe(1);
      expect(mounted.mounted).toEqual({
        Tree: 1,
        Plain: 1,
        Fixed: 1,
        Reader: 1,
        Shelf: 1,
        Toggle: 1,
      });
      const [add, toggle] = container.querySelectorAll('button');
      const added = await countCommits(async () => {
        add?.click();
        await settled();
      });
      expect(added).toEqual({
        commits: 1,
        drawn: { Tree: 1, Plain: 1, Reader: 1 },
        mounted: {},
        contexts: { Count: 1 },
      });
      const toggled = await countCommits(async () => {
        toggle?.click();
        await settled();
      });
      expect(toggled).toEqual({ commits: 1, drawn: { Toggle: 1 }, mounted: {}, contexts: {} });
    } finally {
      root.unmount();
      container.remove();
    }
  });
});
