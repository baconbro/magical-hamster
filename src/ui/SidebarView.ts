import { ItemView, type WorkspaceLeaf } from 'obsidian';
import { VIEW_TYPE } from '../settings.ts';
import { mountHamster } from './mount.tsx';
import type { AppProps } from './context.tsx';
import { watchBottomInset } from './inset.ts';

/** The right-sidebar leaf. All it does is host the React tree. */
export class HamsterView extends ItemView {
  private unmount: (() => void) | null = null;
  private unwatch: (() => void) | null = null;
  private detachNotices: (() => void) | null = null;
  private readonly getProps: () => AppProps;

  constructor(leaf: WorkspaceLeaf, getProps: () => AppProps) {
    super(leaf);
    this.getProps = getProps;
  }

  getViewType(): string {
    return VIEW_TYPE;
  }

  getDisplayText(): string {
    return 'Magical Hamster';
  }

  getIcon(): string {
    return 'audio-lines';
  }

  protected async onOpen(): Promise<void> {
    this.contentEl.empty();
    this.contentEl.classList.add('mh-view');
    const props = this.getProps();
    this.unmount = mountHamster(this.contentEl, props);
    this.unwatch = watchBottomInset(this.contentEl);
    this.detachNotices = props.host.notices?.attach(() => this.onScreen()) ?? null;
    // A pane moved or a sidebar resized does not always resize this view's own box.
    this.registerEvent(this.app.workspace.on('layout-change', () => this.remeasure()));
  }

  /**
   * Whether a notice said in this view would be seen: the view is in the page, drawn (not a
   * collapsed sidebar, not behind another tab), with its list of notices (not the box of an
   * error that took the sidebar down), in the window the user is in (Obsidian's settings open in
   * a window of their own, and its notices go to that window) and not under a modal, such as a
   * confirmation or the command palette, which Obsidian's own notices are drawn above.
   */
  private onScreen(): boolean {
    const el = this.contentEl;
    if (!el.isConnected || !el.isShown() || el.offsetWidth === 0 || el.offsetHeight === 0) return false;
    if (el.querySelector('[data-mh-notices]') === null) return false;
    if (el.win !== activeWindow) return false;
    return el.doc.body.querySelector(':scope > .modal-container') === null;
  }

  private remeasure(): void {
    this.unwatch?.();
    this.unwatch = this.contentEl.isConnected ? watchBottomInset(this.contentEl) : null;
  }

  protected async onClose(): Promise<void> {
    this.detachNotices?.();
    this.detachNotices = null;
    this.unwatch?.();
    this.unwatch = null;
    this.unmount?.();
    this.unmount = null;
    this.contentEl.classList.remove('mh-view');
  }
}
