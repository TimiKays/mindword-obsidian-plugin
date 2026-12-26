import { Plugin, TFile } from 'obsidian';
import { MINDMAP_VIEW_TYPE, MindmapView } from './src/mindmap-view';

export default class MindWordMindmapPlugin extends Plugin {
  async onload(): Promise<void> {
    this.registerView(MINDMAP_VIEW_TYPE, leaf => new MindmapView(leaf));

    this.addRibbonIcon('network', '打开思维导图', () => {
      void this.openView();
    });

    this.addCommand({
      id: 'open-mindmap-view',
      name: '打开思维导图视图',
      callback: () => {
        void this.openView();
      },
    });

    this.registerEvent(
      this.app.workspace.on('file-menu', (menu, file) => {
        if (!(file instanceof TFile) || file.extension !== 'md') return;
        menu.addItem(item =>
          item
            .setTitle('在思维导图中打开')
            .setIcon('network')
            .onClick(() => {
              void this.openView(file);
            }),
        );
      }),
    );
  }

  async openView(file?: TFile): Promise<void> {
    if (file) {
      await this.app.workspace.getLeaf(false).openFile(file);
    }
    const existing = this.app.workspace.getLeavesOfType(MINDMAP_VIEW_TYPE);
    let leaf = existing[0];
    if (!leaf) {
      leaf = this.app.workspace.getRightLeaf(false) ?? this.app.workspace.getLeaf(true);
      await leaf.setViewState({ type: MINDMAP_VIEW_TYPE, active: true });
    }
    this.app.workspace.revealLeaf(leaf);
  }
}
