// Clipboard and drag events for tests. jsdom has neither ClipboardEvent nor DragEvent, so these
// are events of their own that carry what a handler reads: `clipboardData` or `dataTransfer`.

class TestClipboardEvent extends Event {
  constructor(
    type: string,
    readonly clipboardData: DataTransfer | null,
  ) {
    super(type);
  }
}

class TestDragEvent extends MouseEvent {
  constructor(
    type: string,
    readonly dataTransfer: DataTransfer | null,
  ) {
    super(type);
  }
}

/** A clipboard event, `paste` by default, with the data it carries, none by default. */
export const clipboardEvent = (
  type = 'paste',
  clipboardData: DataTransfer | null = null,
): ClipboardEvent => new TestClipboardEvent(type, clipboardData);

/** A drag event, `drop` by default, with the data it carries, none by default. */
export const dragEvent = (type = 'drop', dataTransfer: DataTransfer | null = null): DragEvent =>
  new TestDragEvent(type, dataTransfer);
