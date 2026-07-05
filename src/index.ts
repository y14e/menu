/**
 * Menu
 * WAI-ARIA compliant menu (menu button) pattern implementation in TypeScript.
 * Supports checkbox item, radio item, and infinitely nested menus.
 *
 * @version 3.4.15
 * @author Yusuke Kamiyamane
 * @license MIT
 * @copyright Copyright (c) Yusuke Kamiyamane
 * @see {@link https://github.com/y14e/menu}
 */

// -----------------------------------------------------------------------------
// Imports
// -----------------------------------------------------------------------------

import type { Middleware, MiddlewareData, Placement } from '@floating-ui/dom';
import {
  arrow,
  autoUpdate,
  computePosition,
  flip,
  offset,
  shift,
} from '@floating-ui/dom';
import {
  addTokenToAttribute,
  restoreAttributes,
  saveAttributes,
} from '@y14e/attributes-utils';
import { createPortal } from '@y14e/portal';
import { createRovingTabIndex } from '@y14e/roving-tabindex';
import { getActiveElement } from 'power-focusable';
import type { DeepRequired } from 'utility-types';

// -----------------------------------------------------------------------------
// Types
// -----------------------------------------------------------------------------

export interface MenuOptions {
  readonly animation?: {
    readonly duration?: number;
  };
  readonly delay?: number;
  readonly _onBlurWithin?: (
    menu: Menu,
    next: HTMLElement | null,
    wasOpen: boolean,
  ) => void;
  readonly _onClose?: (menu: Menu, reason: _MenuCloseReason) => void;
  readonly _onFocusWithin?: (menu: Menu, previous: HTMLElement | null) => void;
  readonly popover?: {
    readonly menu?: MenuPopoverOptions;
    readonly submenu?: MenuPopoverOptions;
    readonly transformOrigin?: boolean;
  };
  readonly selector?: {
    readonly checkboxItem?: string;
    readonly group?: string;
    readonly item?: string;
    readonly list?: string;
    readonly radioItem?: string;
    readonly trigger?: string;
  };
}

export type _MenuCloseReason =
  | 'escape'
  | 'outside'
  | 'shift-tab'
  | 'tab'
  | 'trigger'
  | undefined;

export interface MenuPopoverOptions {
  readonly arrow?: boolean;
  readonly middleware?: Middleware[];
  readonly placement?: Placement | string;
}

interface InternalOptions {
  readonly externalTrigger?: HTMLElement;
  readonly isMenubar?: boolean;
  readonly isPortal?: boolean;
  readonly isSubmenu?: boolean;
  readonly popoverRef?: HTMLElement | null;
}

// -----------------------------------------------------------------------------
// APIs
// -----------------------------------------------------------------------------

export default class Menu {
  static defaults: MenuOptions = {};
  static #menus: Menu[] = [];

  #rootElement!: HTMLElement;
  #defaults = {
    animation: { duration: 300 },
    delay: 200,
    _onBlurWithin: () => {},
    _onClose: () => {},
    _onFocusWithin: () => {},
    popover: {
      menu: {
        arrow: true,
        middleware: [flip(), offset(), shift()],
        placement: 'bottom-start',
      },
      submenu: {
        arrow: true,
        middleware: [flip(), offset(), shift()],
        placement: 'right-start',
      },
      transformOrigin: true,
    },
    selector: {
      checkboxItem: '[role="menuitemcheckbox"]',
      group: '[role="group"]',
      item: '[role^="menuitem"]',
      list: '[role="menu"]',
      radioItem: '[role="menuitemradio"]',
      trigger: '[data-menu-trigger]',
    },
  } as DeepRequired<MenuOptions>;
  #settings!: DeepRequired<MenuOptions>;
  #externalTrigger!: HTMLElement | null;
  #isMenubar!: boolean;
  #isPortal!: boolean;
  #isSubmenu!: boolean;
  #popoverRef!: HTMLElement | null;
  #triggerElement!: HTMLElement | null;
  #listElement!: HTMLElement | null;
  #listElementsAll: HTMLElement[] = [];
  #itemElements!: HTMLElement[];
  #checkboxItemElements: HTMLElement[] = [];
  #radioItemElements: HTMLElement[] = [];
  #radioItemElementsByGroup = new WeakMap<HTMLElement, HTMLElement[]>();
  #arrowElement!: HTMLElement | null;
  #controller: AbortController | null = null;
  #cleanupPopover: (() => void) | null = null;
  #cleanupPortal: (() => void) | null = null;
  #cleanupRovingTabIndex: (() => void) | null = null;
  #timers: number[] = [];
  #animation: Animation | null = null;
  #submenus: Menu[] = [];
  #submenuTimer: ReturnType<typeof setTimeout> | undefined;
  #wasOpen = false;
  #isDestroyed = false;

  constructor(root: HTMLElement, options?: MenuOptions);

  /**
   * @internal Internal constructor
   */
  constructor(
    root: HTMLElement,
    options?: MenuOptions,
    _internal?: InternalOptions,
  );

  constructor(
    root: HTMLElement,
    options: MenuOptions = {},
    _internal: InternalOptions = {},
  ) {
    if (!(root instanceof HTMLElement)) {
      throw new TypeError('Invalid root element');
    }

    if (root.hasAttribute('data-menu-initialized')) {
      console.warn('Already initialized');
      return;
    }

    this.#rootElement = root;
    this.#defaults = this.#mergeOptions(this.#defaults, Menu.defaults);
    this.#settings = this.#mergeOptions(this.#defaults, options);
    matchMedia('(prefers-reduced-motion: reduce)').matches &&
      Object.assign(this.#settings.animation, { duration: 0 });
    const {
      externalTrigger = null,
      isMenubar = false,
      isPortal = false,
      isSubmenu = false,
    } = _internal;
    this.#externalTrigger = externalTrigger;
    this.#isMenubar = isMenubar;
    this.#isPortal = isPortal;
    this.#isSubmenu = isSubmenu;
    const { selector } = this.#settings;
    this.#triggerElement = this.#rootElement.querySelector<HTMLElement>(
      selector[this.#isSubmenu ? 'item' : 'trigger'],
    );
    this.#popoverRef = _internal.popoverRef ?? this.#triggerElement;
    this.#listElement = this.#rootElement.querySelector<HTMLElement>(
      selector.list,
    );

    if (!this.#listElement) {
      console.warn('Missing list element');
      return;
    }

    this.#listElementsAll = [
      ...this.#rootElement.querySelectorAll<HTMLElement>(`${selector.list}`),
    ];

    this.#itemElements = [
      ...this.#listElement.querySelectorAll<HTMLElement>(
        `${selector.item}:not(:scope ${selector.list} *)`,
      ),
    ];

    if (!this.#itemElements.length) {
      console.warn('Missing item elements');
      return;
    }

    this.#itemElements.forEach((item) => {
      switch (item.role) {
        case 'menuitemcheckbox':
          this.#checkboxItemElements.push(item);
          break;
        case 'menuitemradio':
          this.#radioItemElements.push(item);
          break;
      }
    });

    this.#radioItemElements.forEach((item) => {
      let group = item.closest<HTMLElement>(selector.group);

      if (!group || !this.#rootElement.contains(group)) {
        group = this.#rootElement;
      }

      const items = this.#radioItemElementsByGroup.get(group) ?? [];
      items.push(item);
      this.#radioItemElementsByGroup.set(group, items);
    });

    const settings =
      this.#settings.popover[this.#isSubmenu ? 'submenu' : 'menu'];

    if (settings.arrow) {
      this.#arrowElement = document.createElement('div');
      this.#arrowElement.setAttribute('data-menu-arrow', '');
      this.#listElement.appendChild(this.#arrowElement);
      const middleware = settings.middleware;
      const index = middleware.findIndex((m) => m.name === 'arrow');
      index >= 0 && middleware.splice(index, 1);
      Object.assign(middleware, [
        ...middleware,
        arrow({ element: this.#arrowElement }),
      ]);
    } else {
      this.#arrowElement = null;
    }

    this.#initialize();
  }

  close(): void;

  /**
   * @internal Internal close
   */
  close(_restoreFocus?: boolean): void;

  close(_restoreFocus: boolean = false): void {
    this.#toggle(false, { restoreFocus: _restoreFocus });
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

    this.#timers.forEach((timer) => {
      cancelAnimationFrame(timer);
    });

    this.#timers.length = 0;
    this.#clearSubmenuTimer();
    Menu.#menus = Menu.#menus.filter((menu) => menu !== this);
    this.#submenus &&
      (await Promise.all(this.#submenus.map((submenu) => submenu.destroy())));

    if (!force) {
      try {
        await this.#animation?.finished;
      } catch {}
    }

    this.#animation?.cancel();
    this.#animation = null;
    const trigger = this.#getTrigger();
    const elements = this.#itemElements;
    trigger && elements.push(trigger);
    this.#listElement && elements.push(this.#listElement);
    restoreAttributes(elements);
    this.#externalTrigger = null;
    this.#triggerElement = null;
    this.#listElement = null;
    this.#listElementsAll.length = 0;
    this.#itemElements.length = 0;
    this.#checkboxItemElements.length = 0;
    this.#radioItemElements.length = 0;
    this.#arrowElement = null;

    ['focus-within', 'initialized'].forEach((name) => {
      this.#rootElement.removeAttribute(`data-menu-${name}`);
    });
  }

  _isOpen(): boolean {
    return this.#getTrigger()?.ariaExpanded === 'true';
  }

  open(): void;

  /**
   * @internal Internal open
   */
  open(_initialFocus?: 'first' | 'last' | false): void;

  open(_initialFocus: 'first' | 'last' | false = false): void {
    this.#toggle(true, { initialFocus: _initialFocus });
  }

  #initialize(): void {
    this.#controller = new AbortController();
    const { signal } = this.#controller;
    const trigger = this.#getTrigger();

    if (!this.#isSubmenu) {
      document.addEventListener('pointerdown', this.#_onOutsidePointerDown, {
        signal,
      });
      const elements = [...this.#listElementsAll];
      trigger && elements.unshift(trigger);

      elements.forEach((element) => {
        element.addEventListener('focusin', this.#onRootFocusIn, { signal });
        element.addEventListener('focusout', this.#onRootFocusOut, { signal });
      });
    }

    if (!this.#listElement) {
      return;
    }

    saveAttributes([this.#listElement], ['aria-labelledby', 'id', 'role']);

    if (trigger && this.#triggerElement) {
      saveAttributes(
        [trigger],
        [
          'aria-controls',
          'aria-disabled',
          'aria-expanded',
          'aria-haspopup',
          'id',
          'style',
          'tabindex',
        ],
      );
      const id = Math.random().toString(36).slice(-8);
      this.#listElement.id ||= `menu-list-${id}`;
      addTokenToAttribute(trigger, 'aria-controls', this.#listElement.id);
      trigger.setAttribute('aria-expanded', 'false');
      trigger.setAttribute('aria-haspopup', 'true');
      trigger.id ||= `menu-trigger-${id}`;

      if (!isFocusable(trigger)) {
        trigger.setAttribute('aria-disabled', 'true');
        trigger.setAttribute('tabindex', '-1');
        trigger.style.setProperty('pointer-events', 'none');
      }

      trigger.addEventListener('keydown', this.#onTriggerKeyDown, { signal });
      this.#triggerElement.addEventListener(
        'pointerdown',
        this.#onTriggerPointerDown,
        { signal },
      );
      addTokenToAttribute(this.#listElement, 'aria-labelledby', trigger.id);
    }

    this.#listElement.setAttribute('role', 'menu');
    this.#listElement.addEventListener('keydown', this.#onListKeyDown, {
      signal,
    });

    !this.#isSubmenu &&
      this.#listElementsAll.forEach((list) => {
        list.addEventListener('pointerdown', this.#onListPointerDown, {
          signal,
        });
      });

    saveAttributes(this.#itemElements, [
      'aria-disabled',
      'data-menu-disabled',
      'role',
      'style',
      'tabindex',
    ]);

    this.#itemElements.forEach((item) => {
      const parent = item.parentElement;
      const isDisabled = item.hasAttribute('disabled') || item.tabIndex < 0;

      if (parent?.querySelector(this.#settings.selector.list)) {
        this.#submenus.push(
          new Menu(parent, this.#settings, {
            isMenubar: this.#isMenubar,
            isPortal: !!this.#triggerElement,
            isSubmenu: true,
          }),
        );
      } else if (isDisabled) {
        item.setAttribute('aria-disabled', 'true');
        item.setAttribute('data-menu-disabled', '');
        item.style.setProperty('pointer-events', 'none');
      }

      [this.#checkboxItemElements, this.#radioItemElements].every(
        (list) => !list.includes(item),
      ) && item.setAttribute('role', 'menuitem');

      if (this.#triggerElement) {
        item.addEventListener('pointerenter', this.#onItemPointerEnter, {
          signal,
        });
        item.addEventListener('pointerleave', this.#onItemPointerLeave, {
          signal,
        });
      }
    });

    this.#checkboxItemElements.forEach((item) => {
      item.setAttribute('role', 'menuitemcheckbox');
      item.addEventListener('click', this.#onCheckboxItemClick, { signal });
    });

    this.#radioItemElements.forEach((item) => {
      item.setAttribute('role', 'menuitemradio');
      item.addEventListener('click', this.#onRadioItemClick, { signal });
    });

    const { item, list } = this.#settings.selector;
    this.#cleanupRovingTabIndex = createRovingTabIndex(this.#listElement, {
      direction: 'vertical',
      noMemory: true,
      noStart: !!this.#triggerElement,
      selector: `${item}:not(:scope ${list} *, [data-menu-disabled])`,
      typeahead: true,
      wrap: true,
    });
    Menu.#menus.push(this);
    !this.#isSubmenu &&
      this.#rootElement.setAttribute('data-menu-initialized', '');
  }

  #_onOutsidePointerDown = (event: PointerEvent): void => {
    const paths = event.composedPath();

    if (
      ![this.#rootElement, ...this.#listElementsAll].some(
        (element) => element && paths.includes(element),
      )
    ) {
      this.#onOutsidePointerDown();
    }
  };

  #onOutsidePointerDown = (): void => {
    this.#toggle(false, { closeReason: 'outside' });
  };

  #onRootBlurWithin = (event: FocusEvent): void => {
    if (!this.#rootElement.hasAttribute('data-menu-focus-within')) {
      return;
    }

    const next = event.target;

    if (this.#triggerElement) {
      this.#settings._onBlurWithin(
        this,
        next instanceof HTMLElement ? next : null,
        this.#wasOpen,
      );
      this.#wasOpen = false;
      this.#toggle(false);
    } else {
      this.#submenus.forEach((submenu) => {
        submenu.#toggle(false);
      });
    }

    this.#raf(
      () => this.#rootElement.removeAttribute('data-menu-focus-within'),
      0,
    );
  };

  #onRootFocusIn = (event: FocusEvent): void => {
    if (this.#rootElement.hasAttribute('data-menu-focus-within')) {
      return;
    }

    const previous = Menu.#menus.find((menu) =>
      menu.#rootElement.hasAttribute('data-menu-focus-within'),
    );

    if (previous) {
      previous.#raf(() => {
        previous.#onRootBlurWithin(event);
        previous._isOpen() && previous.#toggle(false);
      }, 0);
    }

    this.#onRootFocusWithin(event);
  };

  #onRootFocusOut = (event: FocusEvent): void => {
    const next = event.relatedTarget;

    if (next instanceof HTMLElement) {
      !Menu.#menus.some((menu) => menu.#containsRoot(next)) &&
        this.#onRootBlurWithin(event);
    } else {
      const target = event.currentTarget;
      (target === this.#getTrigger() || target === this.#listElement) &&
        this.#onRootBlurWithin(event);
    }
  };

  #onRootFocusWithin = (event: FocusEvent): void => {
    const previous = event.relatedTarget;

    // DO NOT REMOVE: This RAF is required for order of blur and focus.
    this.#raf(() => {
      this.#triggerElement &&
        this.#settings._onFocusWithin(
          this,
          previous instanceof HTMLElement ? previous : null,
        );
      this.#rootElement.setAttribute('data-menu-focus-within', '');
    }, 1);
  };

  #onTriggerPointerDown = (event: PointerEvent): void => {
    this.#toggle(
      this.#isPortal ? event.target === this.#triggerElement : !this._isOpen(),
      {
        closeReason: 'trigger',
        initialFocus: 'first',
        isPointer: true,
        restoreFocus: true,
      },
    );
  };

  #onTriggerKeyDown = (event: KeyboardEvent): void => {
    const { key, altKey, ctrlKey, metaKey, shiftKey } = event;

    if ((shiftKey && key !== 'Tab') || altKey || ctrlKey || metaKey) {
      return;
    }

    if (
      ![
        'Tab',
        'Enter',
        'Escape',
        ' ',
        ...(this.#isSubmenu ? ['ArrowRight'] : ['ArrowUp', 'ArrowDown']),
      ].includes(key)
    ) {
      return;
    }

    let shouldPrevent = false;

    switch (key) {
      case 'Tab':
        this.#toggle(false, { closeReason: shiftKey ? 'shift-tab' : 'tab' });
        break;
      case 'Enter':
      case ' ':
        shouldPrevent = true;
        this.#toggle(!this._isOpen(), {
          closeReason: 'trigger',
          initialFocus: 'first',
          restoreFocus: true,
        });
        break;
      case 'Escape':
        this.#toggle(false, { closeReason: 'escape', restoreFocus: true });
        break;
      case 'ArrowRight':
        this.#toggle(true, { initialFocus: 'first' });
        break;
      case 'ArrowLeft':
        break;
      case 'ArrowUp':
      case 'ArrowDown':
        shouldPrevent = true;
        this.#toggle(true);
        this.#itemElements
          .filter(isFocusable)
          .at(key === 'ArrowUp' ? -1 : 0)
          ?.focus();
        break;
    }

    shouldPrevent && event.preventDefault();
  };

  #onListPointerDown = (event: PointerEvent): void => {
    const target = event.target;

    if (!(target instanceof HTMLElement)) {
      return;
    }

    if (!this.#itemElements.includes(target)) {
      event.preventDefault();
    }

    this.#submenus.forEach((submenu) => {
      this.#itemElements.includes(target) &&
        submenu.#triggerElement !== target &&
        submenu.#toggle(false);
    });
  };

  #onListKeyDown = (event: KeyboardEvent): void => {
    const { key, altKey, ctrlKey, metaKey, shiftKey } = event;

    if ((shiftKey && key !== 'Tab') || altKey || ctrlKey || metaKey) {
      return;
    }

    const item = event.target;

    if (!(item instanceof HTMLElement)) {
      return;
    }

    const isBubbling = this.#itemElements.indexOf(item) === -1;

    if (
      ![
        'Tab',
        ...(!isBubbling ? ['Escape', 'ArrowLeft', 'ArrowRight'] : []),
      ].includes(key)
    ) {
      return;
    }

    let shouldPrevent = false;

    switch (key) {
      case 'Tab':
        if (shiftKey && this.#triggerElement && !this.#isSubmenu) {
          event.stopPropagation();
          shouldPrevent = true;
        }

        this.#toggle(false, {
          closeReason: shiftKey ? 'shift-tab' : 'tab',
          restoreFocus: shiftKey,
        });
        break;
      case 'Escape':
        shouldPrevent = true;
        this.#toggle(false, { closeReason: 'escape', restoreFocus: true });
        break;
      case 'ArrowLeft':
        if (this.#isSubmenu) {
          shouldPrevent = true;
          this.#toggle(false, { restoreFocus: true });
        }

        break;
      case 'ArrowRight':
        shouldPrevent = true;
    }

    shouldPrevent && event.preventDefault();

    // Dead end: Menubar left/right arrow key navigation
    if (
      !isBubbling &&
      ((key === 'ArrowLeft' && !this.#isSubmenu) ||
        (key === 'ArrowRight' &&
          !item.parentElement?.querySelector(this.#settings.selector.list)))
    ) {
      this.#isMenubar && this.#dispatchSuperTriggerKeyDown(key);
    }
  };

  #onItemPointerEnter = (event: PointerEvent): void => {
    this.#clearSubmenuTimer();
    const item = event.currentTarget;

    if (!(item instanceof HTMLElement)) {
      return;
    }

    this.#submenuTimer = setTimeout(() => {
      this.#submenus.forEach((submenu) => {
        submenu.#toggle(submenu.#triggerElement === item);
      });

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

    item.setAttribute('aria-checked', String(item.ariaChecked !== 'true'));
  };

  #onRadioItemClick = (event: MouseEvent): void => {
    const item = event.currentTarget;

    if (!(item instanceof HTMLElement)) {
      return;
    }

    const group: HTMLElement =
      item.closest(this.#settings.selector.group) ?? this.#rootElement;

    this.#radioItemElementsByGroup.get(group)?.forEach((i) => {
      i.setAttribute('aria-checked', String(i === item));
    });
  };

  #toggle(
    isOpen: boolean,
    options: {
      closeReason?: _MenuCloseReason;
      initialFocus?: 'first' | 'last' | false;
      isPointer?: boolean;
      restoreFocus?: boolean;
    } = {},
  ): void {
    const trigger = this.#getTrigger();
    const isChange = trigger?.ariaExpanded !== String(isOpen);
    isChange && trigger?.setAttribute('aria-expanded', String(isOpen));
    const {
      closeReason,
      initialFocus = false,
      isPointer = false,
      restoreFocus = false,
    } = options;

    if (isOpen) {
      if (isChange) {
        Menu.#menus
          .filter((menu) => !menu.#containsRoot(this.#rootElement))
          .forEach((menu) => {
            menu.#toggle(false);
          });

        if (!this.#listElement) {
          return;
        }

        if (!this.#isPortal || (!this.#isSubmenu && this.#triggerElement)) {
          const style = this.#listElement.style;
          style.setProperty('position', 'fixed');

          if (!this.#cleanupPortal) {
            this.#cleanupPortal = createPortal(this.#listElement);
          }

          this.#raf(() => style.removeProperty('position'), 2);
        }

        this.#raf(
          () => this.#listElement?.setAttribute('data-menu-open', ''),
          3,
        );
        const { style } = this.#listElement;
        style.setProperty('display', 'block');
        style.setProperty('opacity', '0');
        this.#triggerElement && this.#updatePopover();
      }

      initialFocus &&
        this.#itemElements
          .filter(isFocusable)
          .at(initialFocus === 'first' ? 0 : -1)
          ?.focus({ focusVisible: !isPointer });
    } else {
      isChange && this.#clearSubmenuTimer();
      restoreFocus && this.#focusTrigger(isPointer);
    }

    if (!isChange) {
      return;
    }

    // Skip if not in popover mode
    if (!this.#triggerElement) {
      return;
    }

    if (!this.#listElement) {
      return;
    }

    if (!isOpen) {
      this.#listElement.removeAttribute('data-menu-open');
      this.#cleanupPopover?.();
      this.#cleanupPopover = null;
    }

    const opacity = getComputedStyle(this.#listElement).getPropertyValue(
      'opacity',
    );
    this.#animation?.cancel();
    const animation = this.#listElement.animate(
      { opacity: isOpen ? [opacity, '1'] : [opacity, '0'] },
      { duration: this.#settings.animation.duration, easing: 'ease' },
    );
    this.#animation = animation;

    const cleanupAnimation = (): void => {
      if (this.#animation === animation) {
        this.#animation = null;
      }
    };

    const { signal } = this.#controller ?? new AbortController();
    this.#animation.addEventListener('cancel', cleanupAnimation, {
      once: true,
      signal,
    });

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

        if (!isOpen) {
          this.#cleanupPortal?.();
          this.#cleanupPortal = null;
          this.#listElement.removeAttribute('data-menu-placement');
          style.setProperty('display', 'none');

          ['left', 'top', 'transform-origin'].forEach((name) => {
            style.removeProperty(name);
          });

          this.#arrowElement &&
            ['left', 'top', 'rotate'].forEach((name) => {
              this.#arrowElement?.style.removeProperty(name);
            });
        }

        style.removeProperty('opacity');
      },
      { once: true, signal },
    );

    if (!this.#isSubmenu && !isOpen) {
      this.#settings._onClose(this, closeReason);
    }

    if (isOpen) {
      this.#wasOpen = true;
    } else if (closeReason && !['outside', 'tab'].includes(closeReason)) {
      this.#wasOpen = false;
    }
  }

  #clearSubmenuTimer(): void {
    if (this.#submenuTimer !== undefined) {
      clearTimeout(this.#submenuTimer);
      this.#submenuTimer = undefined;
    }
  }

  #containsRoot(element: HTMLElement): boolean {
    return (
      this.#rootElement.contains(element) ||
      this.#listElementsAll.some((list) => list.contains(element))
    );
  }

  #dispatchSuperTriggerKeyDown(key: string): void {
    const portal = this.#listElement?.closest('[data-portaled]');
    const ownTrigger = this.#getTrigger();
    const superTrigger = portal
      ? (document.querySelector(`[aria-controls*="${portal.id}"]`) ??
        ownTrigger)
      : ownTrigger;

    if (!(superTrigger instanceof HTMLElement)) {
      return;
    }

    superTrigger.focus();
    superTrigger.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, key }),
    );
  }

  #focusTrigger(isPointer: boolean): void {
    const active = getActiveElement();

    if (!(active instanceof HTMLElement)) {
      return;
    }

    const trigger = this.#getTrigger();
    trigger &&
      trigger !== active &&
      this.#raf(() => trigger.focus({ focusVisible: !isPointer }), 4);
  }

  #getTrigger(): HTMLElement | null {
    return this.#externalTrigger ?? this.#triggerElement;
  }

  #mergeOptions(
    target: DeepRequired<MenuOptions>,
    source: MenuOptions,
  ): DeepRequired<MenuOptions> {
    return {
      ...target,
      ...source,
      animation: { ...target.animation, ...(source.animation ?? {}) },
      popover: {
        ...target.popover,
        ...(source.popover ?? {}),
        menu: {
          ...target.popover?.menu,
          ...(source.popover?.menu ?? {}),
          middleware: Object.assign(
            target.popover?.menu?.middleware,
            source.popover?.menu?.middleware,
          ),
        },
        submenu: {
          ...target.popover?.submenu,
          ...(source.popover?.submenu ?? {}),
          middleware: Object.assign(
            target.popover?.submenu?.middleware,
            source.popover?.submenu?.middleware,
          ),
        },
      },
      selector: { ...target.selector, ...(source.selector ?? {}) },
    };
  }

  #raf(callback: () => void, index: number): void {
    this.#timers[index] !== undefined &&
      cancelAnimationFrame(this.#timers[index]);
    this.#timers[index] = requestAnimationFrame(callback);
  }

  #updatePopover(): void {
    if (!this.#popoverRef) {
      return;
    }

    const compute = (): void => {
      if (!this.#popoverRef || !this.#listElement) {
        return;
      }

      const options =
        this.#settings.popover[this.#isSubmenu ? 'submenu' : 'menu'];
      computePosition(this.#popoverRef, this.#listElement, {
        ...options,
        placement: options.placement as Placement,
      }).then(
        ({
          x: listX,
          y: listY,
          placement,
          middlewareData,
        }: {
          x: number;
          y: number;
          placement: Placement;
          middlewareData: MiddlewareData;
        }) => {
          if (!this.#listElement) {
            return;
          }

          const { style: listStyle } = this.#listElement;
          listStyle.setProperty('left', `${listX}px`);
          listStyle.setProperty('top', `${listY}px`);
          this.#listElement.setAttribute('data-menu-placement', placement);
          this.#settings.popover.transformOrigin &&
            listStyle.setProperty(
              'transform-origin',
              {
                top: '50% 100%',
                'top-start': '0 100%',
                'top-end': '100% 100%',
                right: '0 50%',
                'right-start': '0 0',
                'right-end': '0 100%',
                bottom: '50% 0',
                'bottom-start': '0 0',
                'bottom-end': '100% 0',
                left: '100% 50%',
                'left-start': '100% 0',
                'left-end': '100% 100%',
              }[placement],
            );

          // Skip if not in arrow mode
          if (!this.#arrowElement) {
            return;
          }

          const arrowX = middlewareData.arrow?.x;
          const arrowY = middlewareData.arrow?.y;
          const { style: arrowStyle } = this.#arrowElement;
          arrowStyle.setProperty('left', arrowX ? `${arrowX}px` : '');
          arrowStyle.setProperty(
            'top',
            arrowY ? `${arrowY - this.#arrowElement.offsetHeight / 2}px` : '',
          );
          const side = placement.split('-')[0];

          if (!side) {
            return;
          }

          const styles = {
            top: { position: 'bottom', rotate: '225deg' },
            right: { position: 'left', rotate: '315deg' },
            bottom: { position: 'top', rotate: '45deg' },
            left: { position: 'right', rotate: '135deg' },
          }[side];

          if (!styles) {
            return;
          }

          arrowStyle.setProperty(
            styles.position,
            `${this.#arrowElement.offsetWidth / -2}px`,
          );
          arrowStyle.setProperty('rotate', styles.rotate);
        },
      );
    };

    if (!this.#cleanupPopover) {
      this.#cleanupPopover = autoUpdate(
        this.#popoverRef,
        this.#listElement,
        compute,
      );
    }
  }
}

// -----------------------------------------------------------------------------
// Utils
// -----------------------------------------------------------------------------

function isFocusable(element: HTMLElement): boolean {
  return (
    !element.hasAttribute('data-menu-disabled') &&
    !element.hasAttribute('disabled')
  );
}

// -----------------------------------------------------------------------------
// Exports
// -----------------------------------------------------------------------------

export { flip, offset, shift };
