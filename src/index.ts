import type { Side } from '@floating-ui/dom';
import { arrow, autoUpdate, computePosition, flip, offset, shift } from '@floating-ui/dom';
import { addAttributeToken, restoreAttributes, saveAttributes } from '@y14e/attribute-utils';
import { generateBase62Random } from '@y14e/basen';
import { Button } from '@y14e/button';
import { createPortal } from '@y14e/portal';
import { createRovingTabIndex } from '@y14e/roving-tabindex';
import { getActiveElement } from 'power-focusable';
import { ARROW_STYLES, TRANSFORM_ORIGINS } from './constants';
import { defaults } from './defaults';
import { resolveOptions } from './options';
import type { MenuOptions } from './types';

declare global {
  interface FocusOptions {
    focusVisible?: boolean;
  }
}

export class Menu {
  static defaults: Partial<MenuOptions> = {};
  static #menus: Menu[] = [];
  static #_isSubmenu = false;

  #element!: HTMLElement;
  #settings!: MenuOptions;
  #isSubmenu!: boolean;
  #insideElements: HTMLElement[] = [];
  #triggerElement!: HTMLElement | null;
  #listElement!: HTMLElement | null;
  #itemElements!: HTMLElement[];
  #checkboxItemElements: HTMLElement[] = [];
  #radioItemElements: HTMLElement[] = [];
  #radioItemElementsByGroup = new WeakMap<HTMLElement, HTMLElement[]>();
  #arrowElement: HTMLElement | null = null;
  #controller: AbortController | null = null;
  #cleanupPopover: (() => void) | null = null;
  #cleanupPortal: (() => void) | null = null;
  #cleanupRovingTabIndex: (() => void) | null = null;
  #animation: Animation | null = null;
  #buttons: Button[] = [];
  #submenus: Menu[] = [];
  #submenuTimer: ReturnType<typeof setTimeout> | undefined;
  #isInsidePointerDown = false;
  #isTriggerPointerDown = false;
  #shouldFocusVisible = false;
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
    this.#insideElements = [
      this.#element,
      ...this.#element.querySelectorAll<HTMLElement>(`${list}`),
    ];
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
      Object.assign(middleware, [...middleware, arrow({ element: this.#arrowElement })]);
    }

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
    this.#buttons.map((v) => v.destroy());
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
      document.addEventListener('keydown', this.#onDocumentKeyDown, { signal });
      document.addEventListener('pointerdown', this.#onDocumentPointerDown, { signal });
      document.addEventListener('pointerup', this.#onDocumentPointerUp, { signal });

      for (const inside of this.#insideElements) {
        inside.addEventListener('focusout', this.#onInsideFocusOut, { signal });
        inside.addEventListener('pointerdown', this.#onInsidePointerDown, { signal });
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
      Object.assign(this.#triggerElement, { ariaExpanded: 'false', ariaHasPopup: 'true' });
      this.#triggerElement.id ||= `menu-trigger-${id}`;

      if (!this.#isFocusable(this.#triggerElement)) {
        Object.assign(this.#triggerElement, { ariaDisabled: 'true', tabIndex: '-1' });
        this.#triggerElement.style.setProperty('pointer-events', 'none');
      }

      this.#triggerElement.addEventListener('click', this.#onTriggerClick, { signal });
      this.#triggerElement.addEventListener('keydown', this.#onTriggerKeyDown, { signal });
      this.#triggerElement.addEventListener('pointerdown', this.#onTriggerPointerDown, { signal });
      this.#isSubmenu || this.#buttons.push(new Button(this.#triggerElement));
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

      this.#buttons.push(new Button(item));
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

  #onDocumentKeyDown = (): void => {
    this.#shouldFocusVisible = true;
  };

  #onDocumentPointerDown = (event: PointerEvent): void => {
    this.#shouldFocusVisible = false;
    const path = event.composedPath();
    this.#isTriggerPointerDown = !!(this.#triggerElement && path.includes(this.#triggerElement));

    if (this.#insideElements.some((v) => v && path.includes(v))) {
      return;
    }

    this.#toggle(false);
  };

  #onDocumentPointerUp = (): void => {
    this.#isInsidePointerDown = false;
  };

  #onInsideFocusOut = (event: FocusEvent): void => {
    if (this.#isInsidePointerDown || this.#isTriggerPointerDown) {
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

  #onInsidePointerDown = (event: PointerEvent): void => {
    this.#isInsidePointerDown = true;
    const target = event.target;

    if (target instanceof HTMLElement && !target.closest(this.#settings.selector.item)) {
      event.preventDefault();
    }
  };

  #onTriggerClick = (event: MouseEvent): void => {
    this.#isTriggerPointerDown = false;
    event.preventDefault();
    this.#toggle(
      !this.#isSubmenu
        ? this.#triggerElement?.ariaExpanded !== 'true'
        : event.currentTarget === this.#triggerElement,
    );
  };

  #onTriggerKeyDown = (event: KeyboardEvent): void => {
    this.#shouldFocusVisible = true;
    const { key } = event;

    if (![...(!this.#isSubmenu ? ['ArrowUp', 'ArrowDown'] : ['ArrowRight'])].includes(key)) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    this.#toggle(true, key !== 'ArrowUp' ? 0 : -1);
  };

  #onTriggerPointerDown = (): void => {
    this.#shouldFocusVisible = false;
  };

  #onListKeyDown = (event: KeyboardEvent): void => {
    const { key, shiftKey } = event;

    if (key === 'Tab' && ((!this.#triggerElement && shiftKey) || !shiftKey)) {
      return;
    }

    if (shiftKey && key === 'Tab') {
      this.#toggle(false);

      if (!this.#isSubmenu) {
        this.#triggerElement?.focus();
      } else {
        requestAnimationFrame(() => this.#triggerElement?.focus());
      }

      return;
    }

    if (!['Escape', ...(!this.#isSubmenu ? [] : ['ArrowLeft'])].includes(key)) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    this.#toggle(false);
  };

  #onItemPointerEnter = (event: PointerEvent): void => {
    this.#clearSubmenuTimer();
    const item = event.currentTarget;

    if (!(item instanceof HTMLElement) || !this.#isFocusable(item)) {
      return;
    }

    this.#submenuTimer = setTimeout(() => {
      this.#submenus.map((v) => v.#toggle(v.#triggerElement === item));
      item.focus({ focusVisible: false });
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

  #toggle(shouldOpen: boolean, initialFocusIndex = 0): void {
    if (this.#triggerElement) {
      if (this.#triggerElement.ariaExpanded === `${shouldOpen}`) {
        return;
      }

      this.#triggerElement.setAttribute('aria-expanded', `${shouldOpen}`);
    }

    if (shouldOpen) {
      Menu.#menus.filter((v) => !v.#containsInside(this.#element)).map((v) => v.#toggle(false));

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
      Object.assign(style, { display: 'block', opacity: '0' });
      this.#triggerElement && this.#updatePopover();
      this.#itemElements
        .filter(this.#isFocusable)
        .at(initialFocusIndex)
        ?.focus({ focusVisible: this.#shouldFocusVisible });
    } else {
      this.#clearSubmenuTimer();
      this.#submenus.map((v) => v.#toggle(false));
      const active = getActiveElement();

      if (!(active instanceof HTMLElement)) {
        return;
      }

      this.#triggerElement &&
        this.#containsInside(active) &&
        this.#triggerElement.focus({ focusVisible: this.#shouldFocusVisible });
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

          for (const name of ['bottom', 'left', 'right', 'rotate', 'top'] as const) {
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

  #isFocusable(element: HTMLElement): boolean {
    return !element.hasAttribute('data-menu-disabled') && !element.hasAttribute('disabled');
  }

  #updatePopover(): void {
    if (!this.#triggerElement) {
      return;
    }

    const update = (): void => {
      if (!this.#triggerElement || !this.#listElement) {
        return;
      }

      const settings = this.#settings.popover;
      const { middleware, placement } = settings[!this.#isSubmenu ? 'menu' : 'submenu'];
      computePosition(this.#triggerElement, this.#listElement, { middleware, placement }).then(
        ({ x: lx, y: ly, placement, middlewareData }) => {
          if (!this.#listElement) {
            return;
          }

          Object.assign(this.#listElement.style, {
            left: `${lx}px`,
            top: `${ly}px`,
            transformOrigin: this.#settings.popover.transformOrigin
              ? TRANSFORM_ORIGINS[placement]
              : '',
          });
          this.#listElement.setAttribute('data-menu-placement', placement);

          if (!this.#arrowElement) {
            return;
          }

          const { x: ax, y: ay } = middlewareData.arrow ?? {};
          const { offsetWidth: aw, offsetHeight: ah } = this.#arrowElement;
          const { rotate, position } = ARROW_STYLES[placement.split('-')[0] as Side];
          Object.assign(this.#arrowElement.style, {
            bottom: '',
            left: ax != null ? `${ax}px` : '',
            right: '',
            top: ay != null ? `${ay - ah / 2}px` : '',
            transform: `rotate(${rotate})`,
            [position]: `${-aw / 2}px`,
          });
        },
      );
    };

    if (!this.#cleanupPopover) {
      this.#cleanupPopover = autoUpdate(this.#triggerElement, this.#listElement, update);
    }
  }
}

export { flip, offset, shift };
