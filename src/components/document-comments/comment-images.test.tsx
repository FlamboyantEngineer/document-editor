import { serializeCommentImage } from '@flamboyantengineer/ui-components/comment-composer';
import { render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { Harness, thread } from '../../../test/comment-fixtures.js';
import { installEditorDom } from '../../../test/editor-dom.js';
import { type AssetAdapter, createMemoryHost, type StoredAsset } from '../../host/index.js';
import { commentImageSource, readCommentImageSource } from './comment-images.js';

installEditorDom();

/** Assets kept at `https://assets.test/<id>.png`, one new id for each upload. */
function testAssets(): AssetAdapter & { readonly uploaded: File[] } {
  const stored = new Map<string, StoredAsset>([
    [
      'diagram',
      { id: 'diagram', url: 'https://assets.test/diagram.png', name: 'd.png', mediaType: '' },
    ],
  ]);
  const uploaded: File[] = [];
  return {
    uploaded,
    upload: (file) => {
      uploaded.push(file);
      const id = `shot-${String(uploaded.length)}`;
      const asset = { id, url: `https://assets.test/${id}.png`, name: file.name, mediaType: '' };
      stored.set(id, asset);
      return Promise.resolve({ ok: true, value: asset });
    },
    resolveUrl: (assetId) => stored.get(assetId)?.url ?? '',
  };
}

const imageText = [
  'See the flow:',
  serializeCommentImage({ source: commentImageSource('diagram'), alt: 'Flow', size: 'small' }),
  serializeCommentImage({ source: 'https://elsewhere.test/a.png', alt: 'Outside picture' }),
].join('\n');

const hostWith = (assets: AssetAdapter | undefined) => {
  const host = createMemoryHost({
    person: { id: 'ada', name: 'Ada Lovelace' },
    comments: { threads: { doc: [thread('open', 'open', imageText)] } },
  });
  return { ...host, assets };
};

const png = (name: string) =>
  new File([new Uint8Array([137, 80, 78, 71])], name, { type: 'image/png' });

describe('Comment images', () => {
  it('DOCE-COMMENTS-2.50 names an asset and its snapshot as a source and reads it back', () => {
    expect(commentImageSource('a b')).toBe('asset:a%20b');
    expect(commentImageSource('a', 'a')).toBe('asset:a');
    expect(commentImageSource('a', 'v:2')).toBe('asset:a:v%3A2');
    expect(readCommentImageSource('asset:a:v%3A2')).toEqual({ assetId: 'a', snapshotId: 'v:2' });
    expect(readCommentImageSource('asset:a%20b')).toEqual({
      assetId: 'a b',
      snapshotId: undefined,
    });
    expect(readCommentImageSource('https://elsewhere.test/a.png')).toBeNull();
    expect(readCommentImageSource('asset:')).toBeNull();
  });

  it('DOCE-COMMENTS-2.50 shows a comment’s asset images from the host and others as their text', async () => {
    render(<Harness host={hostWith(testAssets())} />);
    const margin = screen.getByRole('list', { name: 'Comments' });
    const view = await within(margin).findByRole('button', { name: 'View image: Flow' });
    expect(view.querySelector('img')).toHaveAttribute('src', 'https://assets.test/diagram.png');
    expect(within(margin).getByText('Outside picture')).toBeInTheDocument();
    expect(within(margin).queryByRole('img', { name: 'Outside picture' })).not.toBeInTheDocument();
  });

  it('DOCE-COMMENTS-2.50 stores a chosen image through the host’s assets and replies with it', async () => {
    const user = userEvent.setup();
    const assets = testAssets();
    const host = hostWith(assets);
    const { container } = render(<Harness host={host} />);
    const margin = screen.getByRole('list', { name: 'Comments' });
    const card = (await within(margin).findByText(/See the flow/)).closest('[role="group"]');
    if (!(card instanceof HTMLElement)) throw new Error('The thread should show.');
    await user.click(within(card).getByText(/See the flow/));
    await user.click(within(card).getByRole('textbox', { name: 'Reply' }));
    const chooser = container.querySelector<HTMLInputElement>('input[type="file"]');
    if (!chooser) throw new Error('The reply box should offer a file chooser.');
    await user.upload(chooser, png('screenshot.png'));
    expect(assets.uploaded.map((file) => file.name)).toEqual(['screenshot.png']);
    const reply = within(card).getByRole('button', { name: 'Reply' });
    await waitFor(() => expect(reply).toBeEnabled());
    await user.click(reply);
    await waitFor(async () => {
      const listed = await host.comments?.list('doc');
      expect(listed?.ok && listed.value[0]?.entries[1]?.text).toBe('![](asset:shot-1)');
    });
  });

  it('DOCE-COMMENTS-2.50 takes no images without the host’s assets', async () => {
    render(<Harness host={hostWith(undefined)} />);
    const margin = screen.getByRole('list', { name: 'Comments' });
    expect(await within(margin).findByText(/See the flow/)).toBeInTheDocument();
    expect(within(margin).queryByRole('button', { name: /View image/ })).not.toBeInTheDocument();
  });
});
