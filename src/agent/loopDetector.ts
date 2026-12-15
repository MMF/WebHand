/**
 * Stops the agent from repeating itself. Before an action runs, `check` looks at the
 * trailing run of identical actions (same tool + same args):
 *  - a 3rd identical attempt after one that changed nothing is blocked,
 *  - and so is a 5th identical attempt even if the page kept changing.
 */
export class LoopDetector {
  private readonly history: { key: string; changed: boolean | undefined }[] = [];
  blocked = 0;

  static key(tool: string, args: Record<string, unknown>): string {
    const sorted = Object.keys(args)
      .sort()
      .map((k) => `${k}=${JSON.stringify(args[k])}`)
      .join(',');
    return `${tool}(${sorted})`;
  }

  /** Returns a message for the model if this action should be refused as a loop. */
  check(key: string): string | null {
    let run = 0;
    for (let i = this.history.length - 1; i >= 0 && this.history[i]?.key === key; i--) run++;
    const last = this.history.at(-1);
    if ((run >= 2 && last?.key === key && last.changed !== true) || run >= 4) {
      this.blocked++;
      return `Loop detected: ${key} has already run ${run} times in a row${last?.changed === true ? '' : ' without changing the page'}. It was NOT run again. Try a different approach (another element, find, scroll, navigate), or ask the user for help.`;
    }
    return null;
  }

  record(key: string, changed: boolean | undefined): void {
    this.history.push({ key, changed });
    if (this.history.length > 50) this.history.shift();
  }
}
