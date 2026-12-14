/**
 * Maps elements to small, stable integer refs for the lifetime of a document.
 * The same element keeps its ref across snapshots (so the model's references stay valid
 * while the page re-renders around it). A navigation loads a new document and a new
 * registry, which invalidates every old ref; the background detects that via pageId.
 */
export class RefRegistry {
  private readonly ids = new WeakMap<Element, number>();
  private readonly els = new Map<number, WeakRef<Element>>();
  private next = 1;
  /** Refs emitted by the most recent snapshot, in order (for set-of-marks). */
  private pass: number[] = [];

  beginPass(): void {
    this.pass = [];
  }

  lastPass(): { ref: number; el: Element }[] {
    return this.pass.flatMap((ref) => {
      const el = this.get(ref);
      return el ? [{ ref, el }] : [];
    });
  }

  refFor(el: Element): number {
    let id = this.ids.get(el);
    if (id === undefined) {
      id = this.next++;
      this.ids.set(el, id);
      this.els.set(id, new WeakRef(el));
    }
    this.pass.push(id);
    return id;
  }

  /** The live element for a ref, or null if it was removed from the page. */
  get(ref: number): Element | null {
    const el = this.els.get(ref)?.deref();
    if (!el || !el.isConnected) return null;
    return el;
  }

  peek(el: Element): number | undefined {
    return this.ids.get(el);
  }

  /** Drop entries whose element was garbage-collected or detached. */
  prune(): void {
    for (const [id, ref] of this.els) {
      const el = ref.deref();
      if (!el || !el.isConnected) this.els.delete(id);
    }
  }

  get size(): number {
    return this.els.size;
  }
}
