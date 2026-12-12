import { PLACEMENTS } from './constants';
import type { MenuOptions as Options } from './types';

interface ObjectCtor extends ObjectConstructor {
  entries<K extends string, V>(o: Partial<Record<K, V>>): [K, V][];
}

// biome-ignore lint: enhanced type definitions for Object constructor
declare const Object: ObjectCtor;

export function resolveOptions(defaults: Options, source: Partial<Options>): Options {
  const merged = {
    ...defaults,
    ...source,
    animation: { ...defaults.animation, ...(source.animation ?? {}) },
    popover: {
      ...defaults.popover,
      ...(source.popover ?? {}),
      menu: {
        ...defaults.popover.menu,
        ...(source.popover?.menu ?? {}),
      },
      submenu: {
        ...defaults.popover.submenu,
        ...(source.popover?.submenu ?? {}),
      },
    },
    selector: { ...defaults.selector, ...(source.selector ?? {}) },
  };
  const mergedAnimation = merged.animation;
  const duration = mergedAnimation.duration;
  const defaultAnimation = defaults.animation;

  if (typeof duration !== 'number' || Number.isNaN(duration)) {
    const duration = defaultAnimation.duration;
    console.warn(`Invalid animation duration. Fallback: ${duration} (ms).`);
    mergedAnimation.duration = duration;
  }

  if (duration < 0) {
    console.warn('Invalid animation duration. Fallback: 0 (ms).');
    mergedAnimation.duration = 0;
  }

  const mergedPopover = merged.popover;
  const mergedPopoverMenu = mergedPopover.menu;
  const defaultPopover = defaults.popover;
  const defaultPopoverMenu = defaultPopover.menu;

  if (typeof mergedPopoverMenu.arrow !== 'boolean') {
    const arrow = defaultPopoverMenu.arrow;
    console.warn(`Invalid popover menu arrow option. Fallback: ${arrow}.`);
    mergedPopoverMenu.arrow = arrow;
  }

  if (!Array.isArray(mergedPopoverMenu.middleware)) {
    const middleware = defaultPopoverMenu.middleware;
    console.warn(`Invalid popover menu middleware option. Fallback: ${middleware}.`);
    mergedPopoverMenu.middleware = middleware;
  }

  if (!PLACEMENTS.includes(mergedPopoverMenu.placement)) {
    const placement = defaultPopoverMenu.placement;
    console.warn(`Invalid popover menu placement option. Fallback: ${placement}.`);
    mergedPopoverMenu.placement = placement;
  }

  const mergedPopoverSubmenu = mergedPopover.submenu;
  const defaultPopoverSubmenu = defaultPopover.submenu;

  if (typeof mergedPopoverSubmenu.arrow !== 'boolean') {
    const arrow = defaultPopoverSubmenu.arrow;
    console.warn(`Invalid popover submenu arrow option. Fallback: ${arrow}.`);
    mergedPopoverSubmenu.arrow = arrow;
  }

  if (!Array.isArray(mergedPopoverSubmenu.middleware)) {
    const middleware = defaultPopoverSubmenu.middleware;
    console.warn(`Invalid popover submenu middleware option. Fallback: ${middleware}.`);
    mergedPopoverSubmenu.middleware = middleware;
  }

  if (!PLACEMENTS.includes(mergedPopoverSubmenu.placement)) {
    const placement = defaultPopoverSubmenu.placement;
    console.warn(`Invalid popover submenu placement option. Fallback: ${placement}.`);
    mergedPopoverSubmenu.placement = placement;
  }

  if (typeof mergedPopover.transformOrigin !== 'boolean') {
    const transformOrigin = defaultPopover.transformOrigin;
    console.warn(`Invalid popover transformOrigin option. Fallback: ${transformOrigin}.`);
    mergedPopover.transformOrigin = transformOrigin;
  }

  const { selector } = merged;

  for (const [name, value] of Object.entries(defaults.selector)) {
    try {
      document.querySelector(selector[name]);
    } catch {
      console.warn(`Invalid ${name} selector. Fallback: '${value}'.`);
      selector[name] = value;
    }
  }

  return merged;
}
