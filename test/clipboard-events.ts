// jsdom has no DataTransfer, ClipboardEvent or DragEvent: these build them as a browser hands them
// to the view's handlers, from a real Event (or MouseEvent) and a data transfer holding the given
// files and data by type.

/** What a data transfer holds: files, and text by type. */
export interface TransferContent {
  readonly files?: readonly File[] | undefined;
  readonly data?: Readonly<Record<string, string>> | undefined;
}

/** A data transfer holding `files` and the text of each type in `data`, which `setData` changes. */
export function dataTransfer({ files = [], data = {} }: TransferContent = {}): DataTransfer {
  const kept = new Map(Object.entries(data));
  const fileList: File[] = [...files];
  const items: DataTransferItem[] = [];
  return {
    dropEffect: 'none',
    effectAllowed: 'all',
    files: Object.assign(fileList, { item: (index: number) => fileList[index] ?? null }),
    items: Object.assign(items, {
      add: () => null,
      clear: () => undefined,
      remove: () => undefined,
    }),
    get types() {
      return [...kept.keys(), ...(fileList.length ? ['Files'] : [])];
    },
    clearData: (type?: string) => (type === undefined ? kept.clear() : void kept.delete(type)),
    getData: (type: string) => kept.get(type) ?? '',
    setData: (type: string, value: string) => void kept.set(type, value),
    setDragImage: () => undefined,
  };
}

// Events of their own that carry what a handler reads, `clipboardData` or `dataTransfer`, typed as
// the browser's events the view's handlers take.
class TestClipboardEvent extends Event {
  constructor(
    type: string,
    readonly clipboardData: DataTransfer | null,
  ) {
    super(type, { bubbles: true, cancelable: true });
  }
}

class TestDragEvent extends MouseEvent {
  constructor(
    type: string,
    readonly dataTransfer: DataTransfer | null,
    init: MouseEventInit,
  ) {
    super(type, { bubbles: true, cancelable: true, ...init });
  }
}

/** A cancelable clipboard event of `type` (`paste`, `copy`, `cut`), `paste` by default, carrying `transfer`. */
export const clipboardEvent = (
  type = 'paste',
  transfer: DataTransfer | null = dataTransfer(),
): ClipboardEvent => new TestClipboardEvent(type, transfer);

/** A cancelable drag event of `type` (`drop`, `dragover`), `drop` by default, as a mouse event, carrying `transfer`. */
export const dragEvent = (
  type = 'drop',
  transfer: DataTransfer | null = null,
  init: MouseEventInit = {},
): DragEvent => new TestDragEvent(type, transfer, init);
