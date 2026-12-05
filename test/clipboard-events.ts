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

/** A cancelable clipboard event of `type` (`paste`, `copy`, `cut`) carrying `transfer`. */
export const clipboardEvent = (type: string, transfer: DataTransfer | null = dataTransfer()) =>
  Object.assign(new Event(type, { bubbles: true, cancelable: true }), { clipboardData: transfer });

/** A cancelable drag event of `type` (`drop`, `dragover`) at a point, carrying `transfer`. */
export const dragEvent = (
  type: string,
  transfer: DataTransfer | null,
  { clientX = 0, clientY = 0 }: { clientX?: number; clientY?: number } = {},
) =>
  Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY }), {
    dataTransfer: transfer,
  });
