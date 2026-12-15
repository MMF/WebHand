/**
 * Maps elements to small integer refs for the lifetime of a document.
 *
 * Refs must survive re-renders: virtualized lists (SharePoint, Gmail…) replace row
 * elements whenever they scroll, and frameworks re-create nodes on state changes. So each
 * ref also remembers a fingerprint (role + accessible name). When a new element shows up
 * with the fingerprint of a ref whose element has gone, it inherits that ref.
 *
 * A navigation loads a new document and a new registry, which invalidates every ref; the
 * background detects that via pageId.
 */
export class RefRegistry {
  private readonly ids = new WeakMap<Element, number>();
  private readonly els = new Map<number, WeakRef<Element>>();
  private readonly prints = new Map<number, string>();
  private next = 1;
  private pass: number[] = [];

  /**
   * Start numbering above `base` (set by the background to the tab's highest ref so far),
   * so refs from an earlier document in the same tab never point at elements in this one.
   * Only applies before the first ref is issued.
   */
  ensureBase(base: number): void {
    if (this.next === 1 && base > 1) this.next = Math.floor(base);
  }

  /** Was this ref ever issued in this document? */
  issued(ref: number): boolean {
    return this.els.has(ref);
  }

  /** Highest ref issued so far (0 if none). */
  maxRef(): number {
    return this.next - 1;
  }

  beginPass(): void {
    this.pass = [];
  }

  /** Refs emitted by the most recent snapshot, in order (for set-of-marks). */
  lastPass(): { ref: number; el: Element }[] {
    return this.pass.flatMap((ref) => {
      const el = this.get(ref);
      return el ? [{ ref, el }] : [];
    });
  }

  /**
   * Ref for an element. `fingerprint` (role|name) lets a re-rendered element take over the
   * ref of an element that left the DOM.
   */
  refFor(el: Element, fingerprint?: string): number {
    let id = this.ids.get(el);
    if (id === undefined && fingerprint) id = this.adoptLost(fingerprint);
    if (id === undefined) id = this.next++;
    this.ids.set(el, id);
    this.els.set(id, new WeakRef(el));
    if (fingerprint) this.prints.set(id, fingerprint);
    this.pass.push(id);
    return id;
  }

  /** A ref whose element is gone and whose fingerprint matches, if exactly one fits best. */
  private adoptLost(fingerprint: string): number | undefined {
    for (const [id, fp] of this.prints) {
      if (fp !== fingerprint) continue;
      const el = this.els.get(id)?.deref();
      if (!el || !el.isConnected) return id;
    }
    return undefined;
  }

  /** The live element for a ref, or null if it isn't currently in the page. */
  get(ref: number): Element | null {
    const el = this.els.get(ref)?.deref();
    if (!el || !el.isConnected) return null;
    return el;
  }

  /** The fingerprint a ref was created with (used to search for it after re-renders). */
  fingerprint(ref: number): string | undefined {
    return this.prints.get(ref);
  }

  peek(el: Element): number | undefined {
    return this.ids.get(el);
  }

  /**
   * Forget refs whose elements were garbage-collected and that can't be re-bound (no
   * fingerprint). Fingerprinted refs are kept so virtualized rows can come back.
   */
  prune(): void {
    for (const [id, ref] of this.els) {
      if (!ref.deref() && !this.prints.has(id)) this.els.delete(id);
    }
    // Bound the fingerprint table on very long-lived pages.
    if (this.prints.size > 20_000) {
      for (const id of [...this.prints.keys()].slice(0, 5_000)) {
        if (!this.get(id)) {
          this.prints.delete(id);
          this.els.delete(id);
        }
      }
    }
  }

  get size(): number {
    let n = 0;
    for (const id of this.els.keys()) if (this.get(id)) n++;
    return n;
  }
}

/** Fingerprint used for re-binding: role and accessible name. */
export const fingerprintOf = (role: string, name: string): string => `${role}|${name}`;
