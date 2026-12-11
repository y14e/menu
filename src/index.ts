import * as fui from '@floating-ui/dom';
import { addAttributeToken, restoreAttributes, saveAttributes } from '@y14e/attribute-utils';
import { generateBase62Random } from '@y14e/basen';
import { createPortal } from '@y14e/portal';
import { createRovingTabIndex } from '@y14e/roving-tabindex';
import { getActiveElement } from 'power-focusable';
import { defaults } from './defaults';
import { resolveOptions } from './options';
import type { MenuOptions } from './types';

export class Menu {
  static defaults: Partial<MenuOptions> = {};
  static #menus: Menu[] = [];
  static #_isSubmenu = false;

  #element!: HTMLElement;
  #settings!: MenuOptions;
  #isSubmenu!: boolean;
  #triggerElement!: HTMLElement | null;
  #listElement!: HTMLElement | null;
  #itemElements!: HTMLElement[];
  #checkboxItemElements: HTMLElement[] = [];
  #radioItemElements: HTMLElement[] = [];
  #radioItemElementsByGroup = new WeakMap<HTMLElement, HTMLElement[]>();
  #arrowElement!: HTMLElement | null;
  #insideElements: HTMLElement[] = [];
  #controller: AbortController | null = null;
  #cleanupPopover: (() => void) | null = null;
  #cleanupPortal: (() => void) | null = null;
  #cleanupRovingTabIndex: (() => void) | null = null;
  #animation: Animation | null = null;
  #submenus: Menu[] = [];
  #submenuTimer: ReturnType<typeof setTimeout> | undefined;
  #isTriggerPointerDown = false;
  #isDestroyed = false;

  constructor(element: HTMLElement, options: Partial<MenuOptions> = {}) {
    this.#isSubmenu = Menu.#_isSubmenu;
    Menu.#_isSubmenu = false;

    if (!(element instanceof HTMLElement)) {
      throw new TypeError('Invalid element');
    }

    if (element.hasAttribute('data-menu-initialized')) {
      console.warn('Already initialized');
      return;
    }

    this.#element = element;
    this.#settings = resolveOptions(resolveOptions(defaults, Menu.defaults), options);

    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.#settings.animation.duration = 0;
    }

    const { trigger, item, list, group } = this.#settings.selector;
    this.#triggerElement = this.#element.querySelector<HTMLElement>(
      !this.#isSubmenu ? trigger : item,
    );
    this.#listElement = this.#element.querySelector<HTMLElement>(list);

    if (!this.#listElement) {
      console.warn('Missing list element');
      return;
    }

    this.#itemElements = [
      ...this.#listElement.querySelectorAll<HTMLElement>(`${item}:not(:scope ${list} *)`),
    ];

    if (!this.#itemElements.length) {
      console.warn('Missing item elements');
      return;
    }

    for (const item of this.#itemElements) {
      switch (item.role) {
        case 'menuitemcheckbox':
          this.#checkboxItemElements.push(item);
          break;
        case 'menuitemradio':
          this.#radioItemElements.push(item);
          break;
      }
    }

    for (const item of this.#radioItemElements) {
      let g = item.closest<HTMLElement>(group);

      if (!g || !this.#element.contains(g)) {
        g = this.#element;
      }

      const items = this.#radioItemElementsByGroup.get(g) ?? [];
      items.push(item);
      this.#radioItemElementsByGroup.set(g, items);
    }

    const settings = this.#settings.popover[!this.#isSubmenu ? 'menu' : 'submenu'];

    if (settings.arrow) {
      this.#arrowElement = document.createElement('div');
      this.#arrowElement.setAttribute('data-menu-arrow', '');
      this.#listElement.appendChild(this.#arrowElement);
      const middleware = settings.middleware;
      const index = middleware.findIndex((v) => v.name === 'arrow');
      index >= 0 && middleware.splice(index, 1);
      Object.assign(middleware, [...middleware, fui.arrow({ element: this.#arrowElement })]);
    } else {
      this.#arrowElement = null;
    }

    this.#insideElements = [
      this.#element,
      ...this.#element.querySelectorAll<HTMLElement>(`${list}`),
    ];
    this.#initialize();
  }

  static #create(element: HTMLElement, options: MenuOptions): Menu {
    Menu.#_isSubmenu = true;

    try {
      return new Menu(element, options);
    } finally {
      Menu.#_isSubmenu = false;
    }
  }

  close(): void {
    this.#toggle(false);
  }

  async destroy(force = false): Promise<void> {
    if (this.#isDestroyed) {
      return;
    }

    this.#isDestroyed = true;
    this.#controller?.abort();
    this.#controller = null;
    this.#cleanupRovingTabIndex?.();
    this.#cleanupRovingTabIndex = null;
    this.#cleanupPortal?.();
    this.#cleanupPortal = null;
    this.#cleanupPopover?.();
    this.#cleanupPopover = null;
    this.#clearSubmenuTimer();
    Menu.#menus = Menu.#menus.filter((v) => v !== this);
    this.#submenus && (await Promise.all(this.#submenus.map((v) => v.destroy())));

    if (!force) {
      try {
        await this.#animation?.finished;
      } catch {}
    }

    this.#animation?.cancel();
    this.#animation = null;
    this.#triggerElement && restoreAttributes(this.#triggerElement);
    this.#listElement && restoreAttributes(this.#listElement);
    restoreAttributes(this.#itemElements);
    this.#insideElements.length = 0;
    this.#triggerElement = null;
    this.#listElement = null;
    this.#itemElements.length = 0;
    this.#checkboxItemElements.length = 0;
    this.#radioItemElements.length = 0;
    this.#arrowElement = null;
    this.#element.removeAttribute(`data-menu-initialized`);
  }

  open(): void {
    this.#toggle(true);
  }

  #initialize(): void {
    this.#controller = new AbortController();
    const { signal } = this.#controller;

    if (!this.#isSubmenu) {
      document.addEventListener('pointerdown', this.#onOutsidePointerDown, { signal });

      for (const inside of this.#insideElements) {
        inside.addEventListener('focusout', this.#onInsideFocusOut, { signal });
      }
    }

    if (!this.#listElement) {
      return;
    }

    saveAttributes(this.#listElement, ['aria-labelledby', 'id', 'role']);

    if (this.#triggerElement) {
      saveAttributes(this.#triggerElement, [
        'aria-controls',
        'aria-disabled',
        'aria-expanded',
        'aria-haspopup',
        'id',
        'style',
        'tabindex',
      ]);
      const id = generateBase62Random(4);
      this.#listElement.id ||= `menu-list-${id}`;
      addAttributeToken(this.#triggerElement, 'aria-controls', this.#listElement.id);
      this.#triggerElement.setAttribute('aria-expanded', 'false');
      this.#triggerElement.setAttribute('aria-haspopup', 'true');
      this.#triggerElement.id ||= `menu-trigger-${id}`;

      if (!isFocusable(this.#triggerElement)) {
        this.#triggerElement.setAttribute('aria-disabled', 'true');
        this.#triggerElement.setAttribute('tabindex', '-1');
        this.#triggerElement.style.setProperty('pointer-events', 'none');
      }

      this.#triggerElement.addEventListener('keydown', this.#onTriggerKeyDown, { signal });
      this.#triggerElement.addEventListener('click', this.#onTriggerClick, { signal });
      addAttributeToken(this.#listElement, 'aria-labelledby', this.#triggerElement.id);
    }

    this.#listElement.setAttribute('role', 'menu');
    this.#listElement.addEventListener('keydown', this.#onListKeyDown, { signal });
    saveAttributes(this.#itemElements, [
      'aria-disabled',
      'data-menu-disabled',
      'role',
      'style',
      'tabindex',
    ]);

    for (const item of this.#itemElements) {
      const parent = item.parentElement;
      const isDisabled = item.hasAttribute('disabled') || item.tabIndex < 0;

      if (parent?.querySelector(this.#settings.selector.list)) {
        const submenu = Menu.#create(parent, this.#settings);
        submenu && this.#submenus.push(submenu);
      } else if (isDisabled) {
        item.setAttribute('aria-disabled', 'true');
        item.setAttribute('data-menu-disabled', '');
        item.style.setProperty('pointer-events', 'none');
      }

      [...this.#checkboxItemElements, ...this.#radioItemElements].includes(item) ||
        item.setAttribute('role', 'menuitem');

      if (this.#triggerElement) {
        item.addEventListener('pointerenter', this.#onItemPointerEnter, { signal });
        item.addEventListener('pointerleave', this.#onItemPointerLeave, { signal });
      }
    }

    for (const item of this.#checkboxItemElements) {
      item.setAttribute('role', 'menuitemcheckbox');
      item.addEventListener('click', this.#onCheckboxItemClick, { signal });
    }

    for (const item of this.#radioItemElements) {
      item.setAttribute('role', 'menuitemradio');
      item.addEventListener('click', this.#onRadioItemClick, { signal });
    }

    const { selector } = this.#settings;
    this.#cleanupRovingTabIndex = createRovingTabIndex(this.#listElement, {
      direction: 'vertical',
      noMemory: true,
      noStart: !!this.#triggerElement,
      selector: `${selector.item}:not(:scope ${selector.list} *, [data-menu-disabled])`,
      typeahead: true,
      wrap: true,
    });
    Menu.#menus.push(this);
    this.#isSubmenu || this.#element.setAttribute('data-menu-initialized', '');
  }

  #onOutsidePointerDown = (event: PointerEvent): void => {
    const path = event.composedPath();
    this.#isTriggerPointerDown = !!(this.#triggerElement && path.includes(this.#triggerElement));

    if (this.#insideElements.some((v) => v && path.includes(v))) {
      return;
    }

    this.#toggle(false);
  };

  #onInsideFocusOut = (event: FocusEvent): void => {
    if (this.#isTriggerPointerDown) {
      return;
    }

    const target = event.relatedTarget;

    if (
      target instanceof HTMLElement &&
      this.#insideElements.some((v) => v.contains(target)) &&
      !target.hasAttribute('data-portal-sentinel')
    ) {
      return;
    }

    this.#toggle(false);
  };

  #onTriggerClick = (event: MouseEvent) => {
    this.#isTriggerPointerDown = false;
    event.preventDefault();
    this.#toggle(
      !this.#isSubmenu
        ? this.#triggerElement?.ariaExpanded !== 'true'
        : event.currentTarget === this.#triggerElement,
    );
  };

  #onTriggerKeyDown = (event: KeyboardEvent) => {
    const { key } = event;

    if (
      !['Enter', ' ', ...(!this.#isSubmenu ? ['ArrowUp', 'ArrowDown'] : ['ArrowRight'])].includes(
        key,
      )
    ) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();

    if (key !== 'Enter' && key !== ' ') {
      this.open();
    }

    const focusables = this.#itemElements.filter(isFocusable);
    let index = 0;

    switch (key) {
      case 'Enter':
      case ' ':
        this.#triggerElement?.click();
        return;
      case 'ArrowUp':
        index = -1;
        break;
      case 'ArrowRight':
        return;
      case 'ArrowDown':
        index = 0;
        break;
    }

    focusables.at(index)?.focus();
  };

  #onListKeyDown = (event: KeyboardEvent): void => {
    const { key, shiftKey } = event;

    if (key === 'Tab' && ((!this.#triggerElement && shiftKey) || !shiftKey)) {
      return;
    }

    if (shiftKey && key === 'Tab') {
      this.close();
      requestAnimationFrame(() => this.#triggerElement?.focus());
      return;
    }

    if (!['Enter', 'Escape', ' ', ...(this.#isSubmenu ? ['ArrowLeft'] : [])].includes(key)) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    const active = getActiveElement();

    if (!(active instanceof HTMLElement)) {
      return;
    }

    switch (key) {
      case 'Tab':
      case 'Escape':
      case 'ArrowLeft':
        this.close();
        return;
      case 'Enter':
      case ' ':
        active.click();
        return;
    }
  };

  #onItemPointerEnter = (event: PointerEvent): void => {
    this.#clearSubmenuTimer();
    const item = event.currentTarget;

    if (!(item instanceof HTMLElement)) {
      return;
    }

    this.#submenuTimer = setTimeout(() => {
      this.#submenus.map((v) => v.#toggle(v.#triggerElement === item));
      item.focus();
    }, this.#settings.delay);
  };

  #onItemPointerLeave = (): void => {
    this.#clearSubmenuTimer();
  };

  #onCheckboxItemClick = (event: MouseEvent): void => {
    const item = event.currentTarget;

    if (!(item instanceof HTMLElement)) {
      return;
    }

    item.setAttribute('aria-checked', `${item.ariaChecked !== 'true'}`);
  };

  #onRadioItemClick = (event: MouseEvent): void => {
    const item = event.currentTarget;

    if (!(item instanceof HTMLElement)) {
      return;
    }

    this.#radioItemElementsByGroup
      .get(item.closest<HTMLElement>(this.#settings.selector.group) ?? this.#element)
      ?.map((v) => v.setAttribute('aria-checked', `${v === item}`));
  };

  #toggle(shouldOpen: boolean): void {
    if (this.#triggerElement) {
      if (this.#triggerElement.ariaExpanded === `${shouldOpen}`) {
        return;
      }

      this.#triggerElement.setAttribute('aria-expanded', `${shouldOpen}`);
    }

    if (shouldOpen) {
      Menu.#menus.filter((v) => !v.#containsInside(this.#element)).map((v) => v.close());

      if (!this.#listElement) {
        return;
      }

      const { style } = this.#listElement;

      if (!this.#isSubmenu && this.#triggerElement) {
        style.setProperty('position', 'fixed');
        this.#cleanupPortal = createPortal(this.#listElement);
        requestAnimationFrame(() => style.removeProperty('position'));
      }

      requestAnimationFrame(() => this.#listElement?.setAttribute('data-menu-open', ''));
      style.setProperty('display', 'block');
      style.setProperty('opacity', '0');
      this.#triggerElement && this.#updatePopover();
      this.#itemElements.filter(isFocusable).at(0)?.focus();
    } else {
      this.#clearSubmenuTimer();
      this.#submenus.map((v) => v.#toggle(false));
      const active = getActiveElement();

      if (!(active instanceof HTMLElement)) {
        return;
      }

      this.#triggerElement && this.#containsInside(active) && this.#triggerElement.focus();
    }

    // Skip if not in popover mode
    if (!this.#triggerElement) {
      return;
    }

    if (!this.#listElement) {
      return;
    }

    if (!shouldOpen) {
      this.#listElement.removeAttribute('data-menu-open');
      this.#cleanupPopover?.();
      this.#cleanupPopover = null;
    }

    const opacity = getComputedStyle(this.#listElement).getPropertyValue('opacity');
    this.#animation?.cancel();
    const animation = this.#listElement.animate(
      { opacity: shouldOpen ? [opacity, '1'] : [opacity, '0'] },
      { duration: this.#settings.animation.duration, easing: 'ease' },
    );
    this.#animation = animation;

    const cleanupAnimation = (): void => {
      if (this.#animation === animation) {
        this.#animation = null;
      }
    };

    const { signal } = this.#controller ?? new AbortController();
    this.#animation.addEventListener('cancel', cleanupAnimation, { once: true, signal });

    this.#animation.addEventListener(
      'finish',
      () => {
        if (this.#animation !== animation) {
          return;
        }

        cleanupAnimation();

        if (!this.#listElement) {
          return;
        }

        const { style } = this.#listElement;

        if (!shouldOpen) {
          this.#cleanupPortal?.();
          this.#cleanupPortal = null;
          this.#listElement.removeAttribute('data-menu-placement');
          style.setProperty('display', 'none');

          for (const name of ['left', 'top', 'transform-origin'] as const) {
            style.removeProperty(name);
          }

          if (!this.#arrowElement) {
            return;
          }

          for (const name of ['left', 'top', 'rotate'] as const) {
            this.#arrowElement.style.removeProperty(name);
          }
        }

        style.removeProperty('opacity');
      },
      { once: true, signal },
    );
  }

  #clearSubmenuTimer(): void {
    if (this.#submenuTimer !== undefined) {
      clearTimeout(this.#submenuTimer);
      this.#submenuTimer = undefined;
    }
  }

  #containsInside(element: HTMLElement): boolean {
    return this.#insideElements.some((v) => v.contains(element));
  }

  #updatePopover(): void {
    if (!this.#triggerElement) {
      return;
    }

    const compute = (): void => {
      if (!this.#triggerElement || !this.#listElement) {
        return;
      }

      const options = this.#settings.popover[this.#isSubmenu ? 'submenu' : 'menu'];
      fui
        .computePosition(this.#triggerElement, this.#listElement, {
          ...options,
          placement: options.placement,
        })
        .then(({ x: lx, y: ly, placement, middlewareData }) => {
          if (!this.#listElement) {
            return;
          }

          const { style: ls } = this.#listElement;
          ls.setProperty('left', `${lx}px`);
          ls.setProperty('top', `${ly}px`);
          this.#listElement.setAttribute('data-menu-placement', placement);
          this.#settings.popover.transformOrigin &&
            ls.setProperty(
              'transform-origin',
              {
                bottom: '50% 0',
                'bottom-end': '100% 0',
                'bottom-start': '0 0',
                left: '100% 50%',
                'left-end': '100% 100%',
                'left-start': '100% 0',
                right: '0 50%',
                'right-end': '0 100%',
                'right-start': '0 0',
                top: '50% 100%',
                'top-end': '100% 100%',
                'top-start': '0 100%',
              }[placement],
            );

          // Skip if not in arrow mode
          if (!this.#arrowElement) {
            return;
          }

          const { arrow } = middlewareData;

          if (!arrow) {
            return;
          }

          const { x: ax, y: ay } = arrow;
          const { style: as } = this.#arrowElement;
          ax && as.setProperty('left', `${ax}px`);
          ay && as.setProperty('top', `${ay - this.#arrowElement.offsetHeight / 2}px`);
          const side = placement.split('-')[0];

          if (!side) {
            return;
          }

          const styles = {
            bottom: { position: 'top', rotate: '45deg' },
            left: { position: 'right', rotate: '135deg' },
            right: { position: 'left', rotate: '315deg' },
            top: { position: 'bottom', rotate: '225deg' },
          }[side];

          if (!styles) {
            return;
          }

          const { position } = styles;

          switch (position) {
            case 'bottom':
              as.removeProperty('top');
              break;
            case 'left':
              as.removeProperty('right');
              break;
            case 'right':
              as.removeProperty('left');
              break;
            case 'top':
              as.removeProperty('bottom');
              break;
          }

          as.setProperty(position, `${this.#arrowElement.offsetWidth / -2}px`);
          as.setProperty('rotate', styles.rotate);
        });
    };

    if (!this.#cleanupPopover) {
      this.#cleanupPopover = fui.autoUpdate(this.#triggerElement, this.#listElement, compute);
    }
  }
}

function isFocusable(element: HTMLElement): boolean {
  return !element.hasAttribute('data-menu-disabled') && !element.hasAttribute('disabled');
}

export const flip = fui.flip;
export const offset = fui.offset;
export const shift = fui.shift;
