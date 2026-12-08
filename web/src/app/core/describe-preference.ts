import { Injectable, signal } from '@angular/core';

export const DESCRIBE_STORAGE_KEY = 'wheelhouse.describe.v1';

/**
 * Whether Describe it opens expanded in a new event, kept in this browser. It starts folded to one
 * line, since most people fill in the form; someone who opens it keeps it open on this device until
 * they hide it again. Blocked or corrupt storage gives the folded default.
 */
@Injectable({ providedIn: 'root' })
export class DescribePreference {
  private readonly state = signal(this.read());

  readonly open = this.state.asReadonly();

  set(open: boolean): void {
    this.state.set(open);
    try {
      localStorage.setItem(DESCRIBE_STORAGE_KEY, open ? 'open' : 'closed');
    } catch {
      // Private windows and full or blocked storage: the choice just isn't remembered.
    }
  }

  private read(): boolean {
    try {
      return localStorage.getItem(DESCRIBE_STORAGE_KEY) === 'open';
    } catch {
      return false;
    }
  }
}
