import { afterEach, describe, expect, it, vi } from 'vitest';
import { expectInstance } from '../../test/narrowing.js';
import { followLinkClick, type LinkClick, openableAddress, openLink } from './link-opening.js';

// A link in a holder element, clicked with the given init.
function clickOn(href: string, init: MouseEventInit = {}) {
  const holder = document.createElement('div');
  const link = document.createElement('a');
  link.setAttribute('href', href);
  link.append(document.createElement('span'));
  holder.append(link);
  document.body.append(holder);
  const event = new MouseEvent('click', { bubbles: true, cancelable: true, ...init });
  return { holder, link, event, target: expectInstance(link.firstChild, Element) };
}

// Follows the click as the holder's capturing listener does, then dispatches it.
function follow(click: ReturnType<typeof clickOn>, options: Omit<LinkClick, 'owner'>) {
  click.holder.addEventListener('click', (event) =>
    followLinkClick(event, { owner: click.holder, ...options }),
  );
  click.target.dispatchEvent(click.event);
}

describe('link opening', () => {
  afterEach(() => {
    document.body.replaceChildren();
    vi.restoreAllMocks();
  });

  it('DOCE-HOST-1.27 opens only web, mail and telephone addresses', () => {
    expect(openableAddress(' https://example.org/a ')).toBe('https://example.org/a');
    expect(openableAddress('http://example.org')).toBe('http://example.org');
    expect(openableAddress('mailto:someone@example.org')).toBe('mailto:someone@example.org');
    expect(openableAddress('tel:+15550100')).toBe('tel:+15550100');
    for (const refused of ['', '#part', 'page.html', '//example.org', 'ftp://example.org']) {
      expect(openableAddress(refused)).toBeNull();
    }
    expect(openableAddress('javascript:alert(1)')).toBeNull();
    expect(openableAddress(null)).toBeNull();
  });

  it('DOCE-HOST-1.27 hands the address to the host, or opens a new tab with no opener', () => {
    const owner = document.createElement('div');
    const open = vi.fn();
    expect(openLink({ owner, links: { open } }, 'https://example.org/a', null)).toBe(true);
    expect(open).toHaveBeenCalledWith('https://example.org/a', null);
    const tab = vi.spyOn(window, 'open').mockReturnValue(null);
    expect(openLink({ owner }, 'mailto:someone@example.org', null)).toBe(true);
    expect(tab).toHaveBeenCalledWith('mailto:someone@example.org', '_blank', 'noopener,noreferrer');
    expect(openLink({ owner, links: { open } }, 'page.html', null)).toBe(false);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('DOCE-EDITOR-3.10 keeps every click on an owned link from the page, opening where it opens', () => {
    const open = vi.fn();
    const opened = clickOn('https://example.org/a');
    follow(opened, {
      opens: () => true,
      links: { open },
      owns: () => true,
    });
    expect(opened.event.defaultPrevented).toBe(true);
    expect(open).toHaveBeenCalledWith('https://example.org/a', opened.event);

    const closed = clickOn('https://example.org/b');
    follow(closed, {
      opens: () => false,
      links: { open },
      owns: () => true,
    });
    expect(closed.event.defaultPrevented).toBe(true);
    expect(open).toHaveBeenCalledTimes(1);

    // A secondary click belongs to the context menu, and a link not owned to the browser.
    const secondary = clickOn('https://example.org/c', { button: 2 });
    follow(secondary, {
      opens: () => true,
      links: { open },
      owns: () => true,
    });
    const other = clickOn('https://example.org/d');
    follow(other, {
      opens: () => true,
      links: { open },
      owns: () => false,
    });
    expect(other.event.defaultPrevented).toBe(false);
    expect(open).toHaveBeenCalledTimes(1);
  });
});
