// The document editor lab's banners: an in review notice, and with "Notice stack" two more, as a
// host shows when several things need the reader's attention at once.

import type { DocumentBanner } from '../../src/components/index.js';

interface LabBannerState {
  readonly banner: boolean;
  readonly moreBanners: boolean;
  readonly setBanner: (shown: boolean) => void;
  readonly setMoreBanners: (shown: boolean) => void;
}

/** The banners the lab's checkboxes ask for, or none. */
export function labBanners({
  banner,
  moreBanners,
  setBanner,
  setMoreBanners,
}: LabBannerState): readonly DocumentBanner[] | undefined {
  const review: DocumentBanner = {
    id: 'review',
    tone: 'info',
    title: 'In review',
    description: 'Reviewers are reading this version.',
    onDismiss: () => setBanner(false),
  };
  const more: DocumentBanner[] = [
    {
      id: 'expiring',
      tone: 'warning',
      title: 'Review closes soon',
      description: 'Comments made after Friday wait for the next version.',
      onDismiss: () => setMoreBanners(false),
    },
    {
      id: 'offline',
      tone: 'danger',
      title: 'Working offline',
      description: 'Changes are kept on this computer until the connection returns.',
    },
  ];
  const shown = [...(banner ? [review] : []), ...(moreBanners ? more : [])];
  return shown.length > 0 ? shown : undefined;
}
