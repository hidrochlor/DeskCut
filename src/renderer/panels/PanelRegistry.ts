import type { PanelId } from '../state/AppState';
import type { PanelDefinition } from './types';

/** The list of every panel. Adding a panel = one register() call; nothing else changes. */
export class PanelRegistry {
  private readonly panels = new Map<PanelId, PanelDefinition>();

  register(definition: PanelDefinition): void {
    if (this.panels.has(definition.id)) {
      throw new Error(`Panel "${definition.id}" is already registered.`);
    }
    this.panels.set(definition.id, definition);
  }

  get(id: PanelId): PanelDefinition | undefined {
    return this.panels.get(id);
  }

  has(id: PanelId): boolean {
    return this.panels.has(id);
  }

  list(): PanelDefinition[] {
    return [...this.panels.values()];
  }
}
