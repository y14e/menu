import type { MiddlewareData } from '@floating-ui/dom';
import * as fu from '@floating-ui/dom';
import { addAttributeToken, restoreAttributes, saveAttributes } from '@y14e/attribute-utils';
import { createPortal } from '@y14e/portal';
import { createRovingTabIndex } from '@y14e/roving-tabindex';
import { getActiveElement } from 'power-focusable';
import { defaults } from './defaults';
import { resolveOptions } from './options';
import type { InternalOptions, MenuOptions, Placement } from './types';

// -----------------------------------------------------------------------------
// APIs
// -----------------------------------------------------------------------------

export class Menu {
  static defaults: Partial<MenuOptions> = {};
  static #menus: Menu[] = [];

  #rootElement!: HTMLElement;
  #settings!: MenuOptions;
  #isSubmenu!: boolean;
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
  #isDestroyed = false;

  constructor(root: HTMLElement, options?: MenuOptions);

  /**
   * @internal Internal constructor
   */
  constructor(root: HTMLElement, options?: MenuOptions, _internal?: InternalOptions);

  constructor(
    root: HTMLElement,
    options: Partial<MenuOptions> = {},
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
    this.#settings = resolveOptions(resolveOptions(defaults, Menu.defaults), options);
    matchMedia('(prefers-reduced-motion: reduce)').matches &&
      Object.assign(this.#settings.animation, { duration: 0 });
    const { isSubmenu = false } = _internal;
    this.#isSubmenu = isSubmenu;
    const { selector } = this.#settings;
    this.#triggerElement = this.#rootElement.querySelector<HTMLElement>(
      selector[this.#isSubmenu ? 'item' : 'trigger'],
    );
    this.#listElement = this.#rootElement.querySelector<HTMLElement>(selector.list);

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

    const settings = this.#settings.popover[this.#isSubmenu ? 'submenu' : 'menu'];

    if (settings.arrow) {
      this.#arrowElement = document.createElement('div');
      this.#arrowElement.setAttribute('data-menu-arrow', '');
      this.#listElement.appendChild(this.#arrowElement);
      const middleware = settings.middleware;
      const index = middleware.findIndex((m) => m.name === 'arrow');
      index >= 0 && middleware.splice(index, 1);
      Object.assign(middleware, [...middleware, fu.arrow({ element: this.#arrowElement })]);
    } else {
      this.#arrowElement = null;
    }

    this.#initialize();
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

    this.#timers.forEach((timer) => {
      cancelAnimationFrame(timer);
    });

    this.#timers.length = 0;
    this.#clearSubmenuTimer();
    Menu.#menus = Menu.#menus.filter((m) => m !== this);
    this.#submenus && (await Promise.all(this.#submenus.map((s) => s.destroy())));

    if (!force) {
      try {
        await this.#animation?.finished;
      } catch {}
    }

    this.#animation?.cancel();
    this.#animation = null;
    const trigger = this.#triggerElement;
    const elements = this.#itemElements;
    trigger && elements.push(trigger);
    this.#listElement && elements.push(this.#listElement);
    restoreAttributes(elements);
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

  open(): void {
    this.#toggle(true);
  }

  #initialize(): void {
    this.#controller = new AbortController();
    const { signal } = this.#controller;
    const trigger = this.#triggerElement;

    if (!this.#isSubmenu) {
      document.addEventListener('pointerdown', this.#_onOutsidePointerDown, { signal });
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

    saveAttributes(this.#listElement, ['aria-labelledby', 'id', 'role']);

    if (trigger && this.#triggerElement) {
      saveAttributes(trigger, [
        'aria-controls',
        'aria-disabled',
        'aria-expanded',
        'aria-haspopup',
        'id',
        'style',
        'tabindex',
      ]);
      const id = Math.random().toString(36).slice(-8);
      this.#listElement.id ||= `menu-list-${id}`;
      addAttributeToken(trigger, 'aria-controls', this.#listElement.id);
      trigger.setAttribute('aria-expanded', 'false');
      trigger.setAttribute('aria-haspopup', 'true');
      trigger.id ||= `menu-trigger-${id}`;

      if (!isFocusable(trigger)) {
        trigger.setAttribute('aria-disabled', 'true');
        trigger.setAttribute('tabindex', '-1');
        trigger.style.setProperty('pointer-events', 'none');
      }

      trigger.addEventListener('keydown', this.#onTriggerKeyDown, { signal });
      this.#triggerElement.addEventListener('click', this.#onTriggerClick, { signal });
      addAttributeToken(this.#listElement, 'aria-labelledby', trigger.id);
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

    this.#itemElements.forEach((item) => {
      const parent = item.parentElement;
      const isDisabled = item.hasAttribute('disabled') || item.tabIndex < 0;

      if (parent?.querySelector(this.#settings.selector.list)) {
        this.#submenus.push(new Menu(parent, this.#settings, { isSubmenu: true }));
      } else if (isDisabled) {
        item.setAttribute('aria-disabled', 'true');
        item.setAttribute('data-menu-disabled', '');
        item.style.setProperty('pointer-events', 'none');
      }

      [this.#checkboxItemElements, this.#radioItemElements].every((list) => !list.includes(item)) &&
        item.setAttribute('role', 'menuitem');

      if (this.#triggerElement) {
        item.addEventListener('pointerenter', this.#onItemPointerEnter, { signal });
        item.addEventListener('pointerleave', this.#onItemPointerLeave, { signal });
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
    !this.#isSubmenu && this.#rootElement.setAttribute('data-menu-initialized', '');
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
    this.#toggle(false);
  };

  #onRootBlurWithin = (): void => {
    if (this.#triggerElement) {
      this.#toggle(false);
    } else {
      this.#submenus.forEach((submenu) => {
        submenu.#toggle(false);
      });
    }
  };

  #onRootFocusIn = (): void => {};

  #onRootFocusOut = (event: FocusEvent): void => {
    const next = event.relatedTarget;

    if (next instanceof HTMLElement) {
      if (
        [this.#rootElement, ...this.#listElementsAll].some((element) => element?.contains(next)) &&
        !next.hasAttribute('data-portal-sentinel')
      ) {
        return;
      }
    }

    this.#onRootBlurWithin();
  };

  #onTriggerClick = (event: MouseEvent) => {
    event.preventDefault();
    this.#toggle(
      this.#isSubmenu
        ? event.currentTarget === this.#triggerElement
        : this.#triggerElement?.ariaExpanded !== 'true',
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
      this.#submenus.forEach((submenu) => {
        submenu.#toggle(submenu.#triggerElement === item);
      });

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

    const group = item.closest<HTMLElement>(this.#settings.selector.group) ?? this.#rootElement;

    this.#radioItemElementsByGroup.get(group)?.forEach((i) => {
      i.setAttribute('aria-checked', `${i === item}`);
    });
  };

  #toggle(isOpen: boolean): void {
    if (this.#triggerElement?.ariaExpanded === `${isOpen}`) {
      return;
    }

    this.#triggerElement?.setAttribute('aria-expanded', `${isOpen}`);

    if (isOpen) {
      Menu.#menus
        .filter((m) => !m.#containsRoot(this.#rootElement))
        .forEach((menu) => {
          menu.close();
        });

      if (!this.#listElement) {
        return;
      }

      if (!this.#isSubmenu && this.#triggerElement /* || !this.#isPortal */) {
        const style = this.#listElement.style;
        style.setProperty('position', 'fixed');
        this.#cleanupPortal = createPortal(this.#listElement);
        requestAnimationFrame(() => style.removeProperty('position'));
      }

      requestAnimationFrame(() => this.#listElement?.setAttribute('data-menu-open', ''));

      const { style } = this.#listElement;
      style.setProperty('display', 'block');
      style.setProperty('opacity', '0');
      this.#triggerElement && this.#updatePopover();
      this.#itemElements.filter(isFocusable).at(0)?.focus();
    } else {
      this.#clearSubmenuTimer();
      const active = getActiveElement();

      if (!(active instanceof HTMLElement)) {
        return;
      }

      this.#triggerElement && this.#containsRoot(active) && this.#triggerElement.focus();
    }

    /*
    const trigger = this.#getTrigger();
    const isChange = trigger?.ariaExpanded !== String(isOpen);
    isChange && trigger?.setAttribute('aria-expanded', String(isOpen));

    if (isOpen) {
      if (isChange) {
        Menu.#menus
          .filter((m) => !m.#containsRoot(this.#rootElement))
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

          this.#raf(() => style.removeProperty('position'), 3);
        }

        this.#raf(
          () => this.#listElement?.setAttribute('data-menu-open', ''),
          4,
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
    */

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

    const opacity = getComputedStyle(this.#listElement).getPropertyValue('opacity');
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
  }

  #clearSubmenuTimer(): void {
    if (this.#submenuTimer !== undefined) {
      clearTimeout(this.#submenuTimer);
      this.#submenuTimer = undefined;
    }
  }

  #containsRoot(element: HTMLElement): boolean {
    return (
      this.#rootElement.contains(element) || this.#listElementsAll.some((l) => l.contains(element))
    );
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
      fu.computePosition(this.#triggerElement, this.#listElement, {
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
            bottom: { position: 'top', rotate: '45deg' },
            left: { position: 'right', rotate: '135deg' },
            right: { position: 'left', rotate: '315deg' },
            top: { position: 'bottom', rotate: '225deg' },
          }[side];

          if (!styles) {
            return;
          }

          arrowStyle.setProperty(styles.position, `${this.#arrowElement.offsetWidth / -2}px`);
          arrowStyle.setProperty('rotate', styles.rotate);
        },
      );
    };

    if (!this.#cleanupPopover) {
      this.#cleanupPopover = fu.autoUpdate(this.#triggerElement, this.#listElement, compute);
    }
  }
}

// -----------------------------------------------------------------------------
// Utils
// -----------------------------------------------------------------------------

function isFocusable(element: HTMLElement): boolean {
  return !element.hasAttribute('data-menu-disabled') && !element.hasAttribute('disabled');
}

// -----------------------------------------------------------------------------
// Exports
// -----------------------------------------------------------------------------

export const flip = fu.flip;
export const offset = fu.offset;
export const shift = fu.shift;
