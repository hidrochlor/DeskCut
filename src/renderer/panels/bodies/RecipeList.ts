import { activeVersion } from '@shared/project/createProject';
import { formatTime } from '@shared/project/resolution';
import type { RecipeArgs, RecipeParam } from '@shared/recipes/recipe';
import { findClip } from '@shared/timeline/timeline';
import { Component } from '../../core/Component';
import { cx, h } from '../../core/dom';
import { icon } from '../../core/icons';
import { shallowEqual } from '../../core/Store';
import type { AppContext } from '../../state/AppContext';
import type { ListedRecipe } from '../../state/RecipeOps';
import './RecipeList.css';

const WHERE: Record<ListedRecipe['scope'], string> = {
  builtin: 'Built in',
  project: 'This project',
  all: 'All projects',
};

/**
 * Recipes in the Transitions panel: every recipe (built in, this project's, all projects'),
 * opened one at a time to fill in its blanks and apply it (one undoable step). Saved ones can
 * be renamed, removed, or kept for all projects. Your AI writes recipes; there is no editor.
 */
export class RecipeList extends Component {
  private readonly list = h('div', { class: 'dc-recipes__list' });
  private open: string | null = null;
  /** What was typed per recipe and param, kept across redraws. */
  private readonly typed = new Map<string, string>();
  private message: { id: string; text: string; bad: boolean } | null = null;
  private renaming: string | null = null;

  constructor(private readonly ctx: AppContext) {
    super();
  }

  protected render(): HTMLElement {
    return h(
      'div',
      { class: 'dc-recipes' },
      h('span', { class: 'dc-recipes__label' }, 'Recipes'),
      h(
        'span',
        { class: 'dc-recipes__hint' },
        'Effects made of several steps. Ask your AI to save one you like and it shows up here.',
      ),
      this.list,
    );
  }

  protected override onMount(): void {
    this.own(
      this.ctx.store.select(
        (s) => ({
          project: s.project.recipes,
          all: s.settings?.recipes,
          selected: s.editor.selectedClipIds,
          version: activeVersion(s.project),
        }),
        () => this.draw(),
        shallowEqual,
      ),
    );
  }

  private draw(): void {
    const listed = this.ctx.recipes.list();
    if (this.open && !listed.some((l) => l.recipe.id === this.open)) this.open = null;
    this.list.replaceChildren(...listed.map((l) => this.item(l)));
  }

  private item(listed: ListedRecipe): HTMLElement {
    const { recipe, scope } = listed;
    const isOpen = this.open === recipe.id;
    const head =
      this.renaming === recipe.id && scope !== 'builtin'
        ? this.renameInput(listed)
        : h(
            'button',
            {
              class: 'dc-recipes__head',
              attrs: { type: 'button', 'aria-expanded': String(isOpen), title: recipe.description },
              on: {
                click: () => {
                  this.open = isOpen ? null : recipe.id;
                  this.message = null;
                  this.draw();
                },
              },
            },
            icon(isOpen ? 'arrowDown' : 'forward', 12),
            h('span', { class: 'dc-recipes__name' }, recipe.name),
            h(
              'span',
              { class: cx('dc-recipes__where', recipe.source === 'ai' && 'dc-recipes__where--ai') },
              recipe.source === 'ai' && scope !== 'builtin' ? `${WHERE[scope]} · AI` : WHERE[scope],
            ),
          );
    return h(
      'div',
      { class: cx('dc-recipes__item', isOpen && 'dc-recipes__item--open') },
      head,
      isOpen ? this.form(listed) : null,
    );
  }

  private form(listed: ListedRecipe): HTMLElement {
    const { recipe, scope } = listed;
    const state = this.ctx.store.get();
    const version = activeVersion(state.project);
    const selectedId = state.editor.selectedClipIds.length === 1 ? state.editor.selectedClipIds[0]! : null;
    const selected = selectedId ? findClip(version, selectedId) : null;
    const key = (p: RecipeParam): string => `${recipe.id}:${p.name}`;

    const fields = recipe.params.map((p) => {
      const label = h('span', { class: 'dc-recipes__field-label' }, p.label ?? p.name);
      if (p.kind === 'clip') {
        const name = selected
          ? selected.clip.text !== undefined
            ? `“${selected.clip.text.replace(/\*/g, '').slice(0, 24)}”`
            : (state.project.media.find((m) => m.id === selected.clip.mediaId)?.name ?? 'Selected clip')
          : 'Select a clip first';
        return h(
          'div',
          { class: 'dc-recipes__field' },
          label,
          h('span', { class: cx('dc-recipes__clip', !selected && 'dc-recipes__clip--none') }, name),
        );
      }
      const fallback =
        p.kind === 'time'
          ? String(Math.round(state.editor.playheadSec * 100) / 100)
          : p.default !== undefined
            ? String(p.default)
            : '';
      const input = h('input', {
        class: 'dc-recipes__input',
        attrs: {
          type: p.kind === 'text' ? 'text' : 'number',
          step: p.kind === 'text' ? undefined : '0.1',
          value: this.typed.get(key(p)) ?? fallback,
          placeholder: p.kind === 'time' ? 'seconds' : '',
          'aria-label': p.label ?? p.name,
        },
        on: {
          input: () => this.typed.set(key(p), input.value),
          keydown: (e) => e.stopPropagation(),
        },
      });
      return h(
        'label',
        { class: 'dc-recipes__field' },
        label,
        input,
        p.kind === 'time'
          ? h(
              'span',
              { class: 'dc-recipes__unit', attrs: { title: 'Defaults to the playhead' } },
              formatTime(Number(input.value) || 0),
            )
          : null,
      );
    });

    const apply = (): void => {
      const args: RecipeArgs = {};
      for (const p of recipe.params) {
        if (p.kind === 'clip') args[p.name] = selectedId ?? undefined;
        else {
          const raw =
            this.typed.get(key(p)) ??
            (p.kind === 'time' ? String(this.ctx.store.get().editor.playheadSec) : p.default?.toString());
          if (raw !== undefined && raw !== '') args[p.name] = p.kind === 'text' ? raw : Number(raw);
        }
      }
      const problem = this.ctx.recipes.apply(recipe.id, args);
      this.message = problem
        ? { id: recipe.id, text: problem, bad: true }
        : { id: recipe.id, text: `Applied “${recipe.name}”. Undo takes it back in one step.`, bad: false };
      this.draw();
    };

    const message = this.message?.id === recipe.id ? this.message : null;
    const saved = scope === 'project' || scope === 'all';
    return h(
      'div',
      { class: 'dc-recipes__form' },
      recipe.description ? h('p', { class: 'dc-recipes__desc' }, recipe.description) : null,
      ...fields,
      message
        ? h('p', { class: cx('dc-recipes__msg', message.bad && 'dc-recipes__msg--bad') }, message.text)
        : null,
      h(
        'div',
        { class: 'dc-recipes__actions' },
        h('button', { class: 'dc-recipes__apply', attrs: { type: 'button' }, on: { click: apply } }, 'Apply'),
        saved
          ? this.iconButton('pencil', 'Rename', () => {
              this.renaming = recipe.id;
              this.draw();
            })
          : null,
        scope === 'project'
          ? this.iconButton(
              'copy',
              'Keep for all projects',
              () => void this.ctx.recipes.keepForAll(recipe.id),
            )
          : null,
        saved
          ? this.iconButton(
              'trash',
              'Remove this recipe',
              () => void this.ctx.recipes.remove(recipe.id, scope),
            )
          : null,
      ),
    );
  }

  private renameInput(listed: ListedRecipe): HTMLElement {
    const input = h('input', {
      class: 'dc-recipes__input dc-recipes__rename',
      attrs: { type: 'text', value: listed.recipe.name, maxlength: 60, 'aria-label': 'Recipe name' },
    });
    let done = false;
    const finish = (save: boolean): void => {
      if (done) return;
      done = true;
      this.renaming = null;
      if (save && listed.scope !== 'builtin')
        void this.ctx.recipes.rename(listed.recipe.id, listed.scope, input.value);
      this.draw();
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') finish(true);
      if (e.key === 'Escape') finish(false);
    });
    input.addEventListener('blur', () => finish(true));
    queueMicrotask(() => {
      input.focus();
      input.select();
    });
    return input;
  }

  private iconButton(
    name: 'pencil' | 'copy' | 'trash',
    label: string,
    onClick: () => void,
  ): HTMLButtonElement {
    return h(
      'button',
      {
        class: 'dc-recipes__icon',
        attrs: { type: 'button', 'aria-label': label, title: label },
        on: { click: onClick },
      },
      icon(name, 13),
    );
  }
}
