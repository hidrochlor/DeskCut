import { ApplyChanges, checkChanges, readChanges } from '@shared/ai/edits';
import type { DeskCutApi } from '@shared/ipc';
import { ApplyRecipe, RemoveRecipe } from '@shared/commands/recipeCommands';
import { findClip } from '@shared/timeline/timeline';
import { activeVersion } from '@shared/project/createProject';
import { BUILTIN_RECIPES } from '@shared/recipes/builtins';
import { expandRecipe, parseRecipe, RecipeError, type Recipe, type RecipeArgs } from '@shared/recipes/recipe';
import type { Store } from '../core/Store';
import type { Actions } from './actions';
import type { AppState } from './AppState';

export type RecipeScope = 'builtin' | 'project' | 'all';

export interface ListedRecipe {
  recipe: Recipe;
  scope: RecipeScope;
}

/**
 * Recipes (P9): built in, saved with this project, or kept for all projects (Settings).
 * Applying one fills its blanks and runs the edits as one undoable step, checked exactly like
 * an AI proposal. Saving and removing go to the project or to Settings.
 */
export class RecipeOps {
  constructor(
    private readonly store: Store<AppState>,
    private readonly actions: Actions,
    private readonly api?: DeskCutApi,
  ) {}

  /** Every recipe, this project's first, then all-projects ones, then built-ins. A later id doesn't hide an earlier one. */
  list(state: Readonly<AppState> = this.store.get()): ListedRecipe[] {
    const out: ListedRecipe[] = [];
    const add = (recipes: readonly Recipe[] | undefined, scope: RecipeScope): void => {
      for (const recipe of recipes ?? [])
        if (!out.some((o) => o.recipe.id === recipe.id)) out.push({ recipe, scope });
    };
    add(state.project.recipes, 'project');
    add(state.settings?.recipes, 'all');
    add(BUILTIN_RECIPES, 'builtin');
    return out;
  }

  find(id: string): ListedRecipe | undefined {
    return this.list().find((r) => r.recipe.id === id);
  }

  /**
   * Applies a recipe now (the user asked for it in the app, so no Review). Returns null when it
   * worked, or a sentence saying why not.
   */
  apply(id: string, args: RecipeArgs): string | null {
    const listed = this.find(id);
    if (!listed) return 'That recipe no longer exists.';
    const state = this.store.get();
    const version = activeVersion(state.project);
    try {
      const ops = expandRecipe(listed.recipe, args, version);
      const read = readChanges([{ title: listed.recipe.name, ops }]);
      const problem = read.invalid[0] ?? read.unsupported[0];
      if (problem) return problem.reason;
      const checked = checkChanges(state.project, version, read.changes);
      if (checked.rejected[0]) return checked.rejected[0].reason;
      const ok = this.actions.execute(
        new ApplyRecipe(
          listed.recipe.name,
          new ApplyChanges(listed.recipe.name, state.project, checked.accepted),
        ),
      );
      return ok ? null : 'It couldn’t be applied here.';
    } catch (error) {
      return error instanceof RecipeError || error instanceof Error ? error.message : String(error);
    }
  }

  /**
   * Takes off the recipe run that touched this clip: clips it made go, fields it changed come
   * back. One undo step. Returns null when it worked, or a sentence saying why not.
   */
  removeFrom(clipId: string): string | null {
    const found = findClip(activeVersion(this.store.get().project), clipId);
    const tag = found?.clip.recipe;
    if (!tag) return 'This clip wasn’t made by a recipe.';
    return this.actions.execute(new RemoveRecipe(tag.run, tag.name)) ? null : 'It couldn’t be removed here.';
  }

  /** Saves (or replaces, same id) a recipe for this project or for all projects. */
  async save(raw: unknown, scope: 'project' | 'all', source: Recipe['source'] = 'user'): Promise<Recipe> {
    const recipe = parseRecipe(raw, source);
    if (scope === 'project') {
      const others = (this.store.get().project.recipes ?? []).filter((r) => r.id !== recipe.id);
      this.actions.setProjectRecipes([...others, recipe]);
    } else {
      const others = (this.store.get().settings?.recipes ?? []).filter((r) => r.id !== recipe.id);
      await this.saveGlobal([...others, recipe]);
    }
    return recipe;
  }

  async remove(id: string, scope: 'project' | 'all'): Promise<void> {
    if (scope === 'project') {
      this.actions.setProjectRecipes((this.store.get().project.recipes ?? []).filter((r) => r.id !== id));
    } else {
      await this.saveGlobal((this.store.get().settings?.recipes ?? []).filter((r) => r.id !== id));
    }
  }

  async rename(id: string, scope: 'project' | 'all', name: string): Promise<void> {
    const clean = name.trim().slice(0, 60);
    if (!clean) return;
    const rename = (list: readonly Recipe[] | undefined): Recipe[] =>
      (list ?? []).map((r) => (r.id === id ? { ...r, name: clean } : r));
    if (scope === 'project') this.actions.setProjectRecipes(rename(this.store.get().project.recipes));
    else await this.saveGlobal(rename(this.store.get().settings?.recipes));
  }

  /** Moves a project recipe into Settings, so every project has it. */
  async keepForAll(id: string): Promise<void> {
    const recipe = this.store.get().project.recipes?.find((r) => r.id === id);
    if (!recipe) return;
    await this.save(recipe, 'all', recipe.source);
    await this.remove(id, 'project');
  }

  private async saveGlobal(recipes: Recipe[]): Promise<void> {
    const current = this.store.get().settings;
    if (this.api?.settings.setRecipes) this.actions.setSettings(await this.api.settings.setRecipes(recipes));
    else this.actions.setSettings({ ...(current ?? { schemaVersion: 1, watchFolder: null }), recipes });
  }
}
