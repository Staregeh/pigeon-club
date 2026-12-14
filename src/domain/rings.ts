import { RingReplacedEvent } from './types';

/**
 * Rings that belong to one bird. ring_replaced links old and new ring; chains are
 * possible (lost twice) and the event may arrive late or never. Rings are unique,
 * so every linked ring is the same bird: union-find over all replacements.
 */
export class RingBook {
  private parent = new Map<string, string>();

  constructor(replacements: RingReplacedEvent[]) {
    for (const r of replacements) this.union(r.old_ring, r.new_ring);
  }

  private find(ring: string): string {
    let root = ring;
    while (this.parent.has(root) && this.parent.get(root) !== root) root = this.parent.get(root)!;
    return root;
  }

  private union(a: string, b: string): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(ra, rb);
    if (!this.parent.has(rb)) this.parent.set(rb, rb);
  }

  sameBird(a: string, b: string): boolean {
    return a === b || this.find(a) === this.find(b);
  }

  birdKey(ring: string): string {
    return this.find(ring);
  }
}
