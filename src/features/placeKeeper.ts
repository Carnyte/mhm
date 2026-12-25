// The reader's place, written to the library now and then instead of at every scroll or page turn. A write stores the
// story's whole record (hundreds of KB for one with thousands of chapters) and redraws Home and the Library behind the reader.
// Nothing is lost: what waits is written when the app leaves the screen, and the reader records the place itself when a chapter is left.

/** The longest a new place waits (ms). */
export const PLACE_EVERY_MS = 4000;

export class PlaceKeeper {
  private last = -Infinity;
  private waiting?: () => void;
  private timer?: ReturnType<typeof setTimeout>;
  constructor(
    private every = PLACE_EVERY_MS,
    private now: () => number = Date.now,
  ) {}

  /** `write` stores the newest place; `atOnce` for one that mustn't wait (the chapter's end). */
  moved(write: () => void, atOnce = false) {
    this.waiting = write;
    const left = this.last + this.every - this.now();
    // A clock set back would make it wait long.
    if (atOnce || left <= 0 || left > this.every) this.flush();
    else this.timer ??= setTimeout(() => this.flush(), left);
  }

  /** Writes what waits now. */
  flush() {
    const write = this.waiting;
    this.drop();
    if (!write) return;
    this.last = this.now();
    write();
  }

  /** Forgets what waits (its chapter was left and recorded). */
  drop() {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.waiting = undefined;
  }
}
