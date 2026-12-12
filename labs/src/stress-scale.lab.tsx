// The document editor at the sizes the performance budgets name: one section of 5000 blocks, 25
// sections of 200, 1600 blocks under a remote writer, documents of 5, 18, 24, 40 and 300 pages,
// 300 pages beside 500 comment threads, about 100 pages of short lists, one list of 1700 items, one
// table of 1100 and one of 4400 rows, and 170 pages of paragraphs beside the last.

import { REVIEW_SIZE, SCALE_DOCUMENTS, scaleReview } from './stress/scale-documents.js';
import { mountStressLab } from './stress/stress-lab.js';

mountStressLab({
  build: (size) => (SCALE_DOCUMENTS[size] ?? SCALE_DOCUMENTS[0]).build(),
  sizes: SCALE_DOCUMENTS.map(({ label }, value) => ({ label, value })),
  remote: true,
  threads: (size) => (size === REVIEW_SIZE ? scaleReview().threads : null),
});
