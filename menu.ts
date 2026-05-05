/**
 * menu.ts
 *
 * @version 1.0.3
 * @author Yusuke Kamiyamane
 * @license MIT
 * @copyright Copyright (c) Yusuke Kamiyamane
 * @see {@link https://github.com/y14e/menu-ts}
 */

// -----------------------------------------------------------------------------
// Imports
// -----------------------------------------------------------------------------

import {
  arrow,
  autoUpdate,
  computePosition,
  flip,
  offset,
  shift,
} from 'https://cdn.jsdelivr.net/npm/@floating-ui/dom@1.7.6/+esm';
import type { Middleware, MiddlewareData, Placement } from '@floating-ui/dom';

// -----------------------------------------------------------------------------
// Types
// -----------------------------------------------------------------------------

export interface MenuOptions {
  readonly animation?: {
    readonly duration?: number;
  };
  readonly delay?: number;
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

export interface MenuPopoverOptions {
  readonly arrow?: boolean;
  readonly middleware?: Middleware[];
  readonly placement?: Placement;
}

type DeepRequired<T> = T extends (...args: unknown[]) => unknown
  ? T
  : T extends readonly unknown[]
    ? T
    : T extends object
      ? { [K in keyof T]-?: DeepRequired<NonNullable<T[K]>> }
      : NonNullable<T>;

// -----------------------------------------------------------------------------
// APIs
// -----------------------------------------------------------------------------

export default class Menu {
  static #menus: Menu[] = [];

  #rootElement: HTMLElement;
  #defaults = {
    animation: { duration: 300 },
    delay: 200,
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
  };
  #settings: DeepRequired<MenuOptions>;
  #isSubmenu: boolean;
  #triggerElement: HTMLElement | null;
  #listElement: HTMLElement | null;
  #itemElements!: HTMLElement[] | null;
  #itemElementsByFirstChar: Record<string, HTMLElement[]> | null = {};
  #checkboxItemElements: HTMLElement[] | null = [];
  #radioItemElements: HTMLElement[] | null = [];
  #radioItemElementsByGroup: Map<HTMLElement, HTMLElement[]> | null = new Map();
  #arrowElement!: HTMLElement | null;
  #controller: AbortController | null = new AbortController();
  #animation: Animation | null = null;
  #submenus: Menu[] | null = [];
  #submenuTimer: ReturnType<typeof setTimeout> | undefined;
  #isDestroyed = false;
  #cleanupPopover: (() => void) | null = null;

  constructor(root: HTMLElement, options: MenuOptions = {}, isSubmenu = false) {
    if (!(root instanceof HTMLElement)) {
      throw new TypeError('Invalid root element');
    }

    this.#rootElement = root;
    this.#settings = {
      ...this.#defaults,
      ...options,
      animation: { ...this.#defaults.animation, ...(options.animation ?? {}) },
      popover: {
        ...this.#defaults.popover,
        ...(options.popover ?? {}),
        menu: {
          ...this.#defaults.popover.menu,
          ...(options.popover?.menu ?? {}),
          placement: (options.popover?.menu?.placement ??
            this.#defaults.popover.menu.placement) as Placement,
        },
        submenu: {
          ...this.#defaults.popover.submenu,
          ...(options.popover?.submenu ?? {}),
          placement: (options.popover?.submenu?.placement ??
            this.#defaults.popover.submenu.placement) as Placement,
        },
      },
      selector: { ...this.#defaults.selector, ...(options.selector ?? {}) },
    };

    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      Object.assign(this.#settings.animation, { duration: 0 });
    }

    this.#isSubmenu = isSubmenu;
    const { selector } = this.#settings;
    this.#triggerElement = this.#rootElement.querySelector<HTMLElement>(
      selector[!this.#isSubmenu ? 'trigger' : 'item'],
    );
    this.#listElement = this.#rootElement.querySelector<HTMLElement>(
      selector.list,
    );

    if (this.#listElement === null) {
      console.warn('Missing list element');
      return;
    }

    this.#itemElements = [
      ...this.#listElement.querySelectorAll<HTMLElement>(
        `${selector.item}:not(:scope ${selector.list} *)`,
      ),
    ];

    if (this.#itemElements.length === 0) {
      console.warn('Missing item elements');
      return;
    }

    this.#itemElements.forEach((item) => {
      const shortcuts = item.getAttribute('aria-keyshortcuts');
      const keys = (
        shortcuts?.split(/\s+/) ?? [item.textContent?.trim()[0] ?? '']
      )
        .filter((key) => /^\S$/i.test(key))
        .map((key) => key.toLowerCase());

      keys.forEach((key) => {
        if (!this.#itemElementsByFirstChar) {
          throw new Error('Unreachable');
        }

        const items = this.#itemElementsByFirstChar[key] ?? [];
        items.push(item);
        this.#itemElementsByFirstChar[key] = items;
      });

      const first = keys[0];

      if (shortcuts === null && first) {
        item.setAttribute('aria-keyshortcuts', first);
      }

      const role = item.getAttribute('role');

      if (role === 'menuitemcheckbox') {
        this.#checkboxItemElements?.push(item);
      } else if (role === 'menuitemradio') {
        this.#radioItemElements?.push(item);
      }
    });

    this.#radioItemElements?.forEach((item) => {
      let group = item.closest<HTMLElement>(selector.group);

      if (group === null || !this.#rootElement.contains(group)) {
        group = this.#rootElement;
      }

      if (!this.#radioItemElementsByGroup) {
        throw new Error('Unreachable');
      }

      const items = this.#radioItemElementsByGroup.get(group) ?? [];
      items.push(item);
      this.#radioItemElementsByGroup.set(group, items);
    });

    const settings =
      this.#settings.popover[!this.#isSubmenu ? 'menu' : 'submenu'];

    if (settings.arrow) {
      this.#arrowElement = document.createElement('div');
      this.#arrowElement.setAttribute('data-menu-arrow', '');
      this.#listElement.appendChild(this.#arrowElement);
      settings.middleware.push(arrow({ element: this.#arrowElement }));
    } else {
      this.#arrowElement = null;
    }

    this.#initialize();
  }

  open() {
    this.#toggle(true);
  }

  close() {
    this.#toggle(false);
  }

  async destroy(force = false) {
    if (this.#isDestroyed) {
      return;
    }

    this.#isDestroyed = true;
    this.#controller?.abort();
    this.#controller = null;
    this.#cleanupPopover?.();
    this.#cleanupPopover = null;
    this.#clearSubmenuTimer();
    Menu.#menus = Menu.#menus.filter((menu) => menu !== this);
    this.#rootElement.removeAttribute('data-menu-initialized');
    await Promise.all(
      (this.#submenus as Menu[]).map((submenu) => submenu.destroy()),
    );

    if (!this.#animation) {
      throw new Error('Unreachable');
    }

    if (!force) {
      try {
        await this.#animation.finished;
      } catch {}
    }

    this.#animation.cancel();
    this.#triggerElement = null;
    this.#listElement = null;
    this.#itemElements = null;
    this.#itemElementsByFirstChar = null;
    this.#checkboxItemElements = null;
    this.#radioItemElements = null;
    this.#radioItemElementsByGroup = null;
    this.#arrowElement = null;
  }

  #initialize() {
    const { signal } = this.#controller as AbortController;
    document.addEventListener('pointerdown', this.#onOutsidePointerDown, {
      signal,
    });
    this.#rootElement.addEventListener('focusin', this.#onRootFocusIn, {
      signal,
    });
    this.#rootElement.addEventListener('focusout', this.#onRootFocusOut, {
      signal,
    });

    if (!this.#listElement) {
      throw new Error('Unreachable');
    }

    if (this.#triggerElement) {
      const id = Math.random().toString(36).slice(-8);
      this.#listElement.id ||= `menu-list-${id}`;
      this.#triggerElement.setAttribute('aria-controls', this.#listElement.id);
      this.#triggerElement.setAttribute('aria-expanded', 'false');
      this.#triggerElement.setAttribute('aria-haspopup', 'true');
      this.#triggerElement.id ||= `menu-trigger-${id}`;
      this.#triggerElement.setAttribute(
        'tabindex',
        this.#isFocusable(this.#triggerElement) && !this.#isSubmenu
          ? '0'
          : '-1',
      );

      if (!this.#isFocusable(this.#triggerElement)) {
        this.#triggerElement.setAttribute('aria-disabled', 'true');
        this.#triggerElement.style.setProperty('pointer-events', 'none');
      }

      this.#triggerElement.addEventListener('click', this.#onTriggerClick, {
        signal,
      });
      this.#triggerElement.addEventListener('keydown', this.#onTriggerKeyDown, {
        signal,
      });
      this.#listElement.setAttribute(
        'aria-labelledby',
        `${this.#listElement.getAttribute('aria-labelledby') ?? ''} ${this.#triggerElement.id}`.trim(),
      );
    }

    this.#listElement.setAttribute('role', 'menu');
    this.#listElement.addEventListener('keydown', this.#onListKeyDown, {
      signal,
    });

    this.#itemElements?.forEach((item) => {
      const parent = item.parentElement as HTMLElement;

      if (parent.querySelector(this.#settings.selector.list)) {
        this.#submenus?.push(new Menu(parent, this.#settings, true));
      } else if (
        item.hasAttribute('disabled') ||
        item.getAttribute('tabindex') === '-1'
      ) {
        item.setAttribute('aria-disabled', 'true');
        item.setAttribute('data-menu-disabled', '');
        item.style.setProperty('pointer-events', 'none');
      }

      if (
        [this.#checkboxItemElements, this.#radioItemElements].every(
          (list) => !list?.includes(item),
        )
      ) {
        item.setAttribute('role', 'menuitem');
      }

      item.addEventListener('blur', this.#onItemBlur, { signal });
      item.addEventListener('focus', this.#onItemFocus, { signal });
      item.addEventListener('pointerenter', this.#onItemPointerEnter, {
        signal,
      });
      item.addEventListener('pointerleave', this.#onItemPointerLeave, {
        signal,
      });
    });

    this.#checkboxItemElements?.forEach((item) => {
      item.setAttribute('role', 'menuitemcheckbox');
      item.addEventListener('click', this.#onCheckboxItemClick, { signal });
    });

    this.#radioItemElements?.forEach((item) => {
      item.setAttribute('role', 'menuitemradio');
      item.addEventListener('click', this.#onRadioItemClick, { signal });
    });

    this.#resetTabIndex();

    if (!this.#isSubmenu) {
      this.#rootElement.setAttribute('data-menu-initialized', '');
    }

    Menu.#menus.push(this);
  }

  #onOutsidePointerDown = (event: PointerEvent) => {
    if (
      this.#triggerElement === null ||
      event.composedPath().includes(this.#rootElement)
    ) {
      return;
    }

    this.#resetTabIndex();
    this.close();
  };

  #onRootFocusIn = (event: FocusEvent) => {
    if (
      this.#rootElement.contains(event.relatedTarget as Node) &&
      this.#rootElement.contains(this.#getActiveElement())
    ) {
      return;
    }

    this.#resetTabIndex(true);
  };

  #onRootFocusOut = (event: FocusEvent) => {
    if (this.#rootElement.contains(event.relatedTarget as Node)) {
      return;
    }

    this.#resetTabIndex();
    this.close();
  };

  #onTriggerClick = (event: MouseEvent) => {
    event.preventDefault();
    this.#toggle(
      !this.#isSubmenu
        ? this.#triggerElement?.getAttribute('aria-expanded') !== 'true'
        : event.currentTarget === this.#triggerElement,
    );
  };

  #onTriggerKeyDown = (event: KeyboardEvent) => {
    const { key } = event;

    if (
      ![
        'Enter',
        ' ',
        ...(!this.#isSubmenu ? ['ArrowUp', 'ArrowDown'] : ['ArrowRight']),
      ].includes(key)
    ) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    this.open();

    if (!this.#itemElements) {
      throw new Error('Unreachable');
    }

    const focusables = this.#itemElements.filter(this.#isFocusable);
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

  #onListKeyDown = (event: KeyboardEvent) => {
    const { shiftKey, key } = event;

    if (key === 'Tab' && ((!this.#triggerElement && shiftKey) || !shiftKey)) {
      return;
    }

    if (
      ![
        'Enter',
        'Escape',
        ' ',
        'End',
        'Home',
        ...(this.#isSubmenu ? ['ArrowLeft'] : []),
        'ArrowUp',
        'ArrowDown',
      ].includes(key)
    ) {
      const isChar = /^\S$/i.test(key);

      if (
        !isChar ||
        !this.#itemElementsByFirstChar?.[key.toLowerCase()]?.some(
          this.#isFocusable,
        )
      ) {
        if (isChar) {
          event.stopPropagation();
        }

        return;
      }
    }

    event.preventDefault();
    event.stopPropagation();

    if (!this.#itemElements) {
      throw new Error('Unreachable');
    }

    const focusables = this.#itemElements.filter(this.#isFocusable);
    const active = this.#getActiveElement() as HTMLElement;
    const currentIndex = focusables.indexOf(active);
    let newIndex = currentIndex;
    let targetFocusables = focusables;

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
      case 'End':
        newIndex = -1;
        break;
      case 'Home':
        newIndex = 0;
        break;
      case 'ArrowUp':
        newIndex = currentIndex - 1;
        break;
      case 'ArrowDown':
        newIndex = (currentIndex + 1) % focusables.length;
        break;
      default: {
        targetFocusables =
          this.#itemElementsByFirstChar?.[key.toLowerCase()]?.filter(
            this.#isFocusable,
          ) ?? [];
        const foundIndex = targetFocusables.findIndex(
          (focusable) => focusables.indexOf(focusable) > currentIndex,
        );
        newIndex = foundIndex !== -1 ? foundIndex : 0;
      }
    }

    targetFocusables.at(newIndex)?.focus();
  };

  #onItemBlur = (event: FocusEvent) => {
    (event.currentTarget as HTMLElement).setAttribute('tabindex', '-1');
  };

  #onItemFocus = (event: FocusEvent) => {
    (event.currentTarget as HTMLElement).setAttribute('tabindex', '0');
  };

  #onItemPointerEnter = (event: PointerEvent) => {
    this.#clearSubmenuTimer();
    const item = event.currentTarget as HTMLElement;

    this.#submenuTimer = setTimeout(() => {
      this.#submenus?.forEach((submenu) => {
        submenu.#toggle(submenu.#triggerElement === item);
      });

      item.setAttribute('tabindex', '0');
      item.focus();
    }, this.#settings.delay);
  };

  #onItemPointerLeave = () => {
    this.#clearSubmenuTimer();
  };

  #onCheckboxItemClick = (event: MouseEvent) => {
    const item = event.currentTarget as HTMLElement;
    item.setAttribute(
      'aria-checked',
      String(item.getAttribute('aria-checked') === 'false'),
    );
  };

  #onRadioItemClick = (event: MouseEvent) => {
    const item = event.currentTarget as HTMLElement;
    const group = (item.closest(this.#settings.selector.group) ??
      this.#rootElement) as HTMLElement;

    this.#radioItemElementsByGroup?.get(group)?.forEach((i) => {
      i.setAttribute('aria-checked', String(i === item));
    });
  };

  #toggle(isOpen: boolean) {
    if (
      this.#triggerElement?.getAttribute('aria-expanded') === String(isOpen)
    ) {
      return;
    }

    if (this.#triggerElement !== null) {
      requestAnimationFrame(() => {
        this.#triggerElement?.setAttribute('aria-expanded', String(isOpen));
      });
    }

    if (isOpen) {
      Menu.#menus
        .filter((m) => !m.#rootElement.contains(this.#rootElement))
        .forEach((menu) => {
          menu.close();
        });

      const { style } = this.#listElement as HTMLElement;
      style.setProperty('display', 'block');
      style.setProperty('opacity', '0');

      if (this.#triggerElement !== null) {
        this.#updatePopover();
      }

      this.#itemElements?.find(this.#isFocusable)?.focus();
    } else {
      this.#clearSubmenuTimer();

      this.#submenus?.forEach((submenu) => {
        submenu.close();
      });

      if (
        this.#triggerElement !== null &&
        this.#rootElement.contains(this.#getActiveElement())
      ) {
        this.#triggerElement.focus();
      }
    }

    // Skip if not in popover mode
    if (this.#triggerElement === null) {
      return;
    }

    if (!isOpen) {
      this.#cleanupPopover?.();
      this.#cleanupPopover = null;
    }

    const opacity = getComputedStyle(
      this.#listElement as HTMLElement,
    ).getPropertyValue('opacity');
    this.#animation?.cancel();
    this.#animation = (this.#listElement as HTMLElement).animate(
      { opacity: isOpen ? [opacity, '1'] : [opacity, '0'] },
      { duration: this.#settings.animation.duration, easing: 'ease' },
    );

    const cleanupAnimation = () => {
      this.#animation = null;
    };

    const { signal } = this.#controller as AbortController;
    this.#animation.addEventListener('cancel', cleanupAnimation, {
      once: true,
      signal,
    });

    this.#animation.addEventListener(
      'finish',
      () => {
        cleanupAnimation();
        const { style: listStyle } = this.#listElement as HTMLElement;

        if (!isOpen) {
          this.#listElement?.removeAttribute('data-menu-placement');
          listStyle.setProperty('display', 'none');
          listStyle.removeProperty('left');
          listStyle.removeProperty('top');
          listStyle.removeProperty('transform-origin');

          if (this.#arrowElement !== null) {
            const { style: arrowStyle } = this.#arrowElement;
            arrowStyle.removeProperty('left');
            arrowStyle.removeProperty('rotate');
            arrowStyle.removeProperty('top');
          }
        }

        listStyle.removeProperty('opacity');
      },
      { once: true, signal },
    );
  }

  #clearSubmenuTimer() {
    if (this.#submenuTimer !== undefined) {
      clearTimeout(this.#submenuTimer);
      this.#submenuTimer = undefined;
    }
  }

  #getActiveElement() {
    function walk(node: Element | null): Element | null {
      if (node === null) {
        return null;
      }

      const active = node.shadowRoot?.activeElement;
      return active ? walk(active) : node;
    }

    return walk(document.activeElement);
  }

  #isFocusable(element: HTMLElement) {
    return (
      !element.hasAttribute('data-menu-disabled') &&
      !element.hasAttribute('disabled')
    );
  }

  #resetTabIndex(isForce = false) {
    if (this.#triggerElement !== null || isForce) {
      this.#itemElements?.forEach((item) => {
        item.setAttribute('tabindex', '-1');
      });
    } else {
      let isFound = false;

      this.#itemElements?.forEach((item) => {
        if (!isFound && this.#isFocusable(item)) {
          isFound = true;
          item.setAttribute('tabindex', '0');
        } else {
          item.setAttribute('tabindex', '-1');
        }
      });
    }
  }

  #updatePopover() {
    const compute = () => {
      computePosition(
        this.#triggerElement as HTMLElement,
        this.#listElement as HTMLElement,
        this.#settings.popover[!this.#isSubmenu ? 'menu' : 'submenu'],
      ).then(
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
          const { style: listStyle } = this.#listElement as HTMLElement;
          listStyle.setProperty('left', `${listX}px`);
          listStyle.setProperty('top', `${listY}px`);
          this.#listElement?.setAttribute('data-menu-placement', placement);

          if (this.#settings.popover.transformOrigin) {
            const transformOrigins: Record<Placement, string> = {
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
            };
            listStyle.setProperty(
              'transform-origin',
              transformOrigins[placement] as string,
            );
          }

          // Skip if not in arrow mode
          if (this.#arrowElement === null) {
            return;
          }

          const data = middlewareData.arrow as { x: number; y: number };
          const { x: arrowX, y: arrowY } = data;
          const { style: arrowStyle } = this.#arrowElement;
          arrowStyle.setProperty('left', arrowX != null ? `${arrowX}px` : '');
          arrowStyle.setProperty(
            'top',
            arrowY != null
              ? `${arrowY - this.#arrowElement.offsetHeight / 2}px`
              : '',
          );
          const styles: Record<string, { position: string; rotate: string }> = {
            top: { position: 'bottom', rotate: '225deg' },
            right: { position: 'left', rotate: '315deg' },
            bottom: { position: 'top', rotate: '45deg' },
            left: { position: 'right', rotate: '135deg' },
          };
          const style = styles[placement.split('-')[0]] as {
            position: string;
            rotate: string;
          };
          arrowStyle.setProperty(
            style.position,
            `${this.#arrowElement.offsetWidth / -2}px`,
          );
          arrowStyle.setProperty('rotate', style.rotate);
        },
      );
    };

    compute();

    if (this.#cleanupPopover === null) {
      this.#cleanupPopover = autoUpdate(
        this.#triggerElement,
        this.#listElement,
        compute,
      );
    }
  }
}
