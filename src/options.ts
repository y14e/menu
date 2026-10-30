import type { Middleware } from '@floating-ui/dom';
import { PLACEMENTS } from './constants';
import type { MenuOptions as Options, Placement } from './types';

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
  const defaultPopover = defaults.popover;
  const mergedMenuPopover = mergedPopover.menu;
  const defaultMenuPopover = defaultPopover.menu;

  if (typeof mergedMenuPopover.arrow !== 'boolean') {
    const arrow = defaultMenuPopover.arrow;
    console.warn(`Invalid menu popover arrow option. Fallback: ${arrow}.`);
    mergedMenuPopover.arrow = arrow;
  }

  if (!Array.isArray(mergedMenuPopover.middleware)) {
    const middlewares = defaultMenuPopover.middleware as Middleware[];
    console.warn(`Invalid menu popover middleware option. Fallback: ${middlewares}.`);
    mergedMenuPopover.middleware = middlewares;
  }

  if (!PLACEMENTS.includes(mergedMenuPopover.placement)) {
    const placement = defaultMenuPopover.placement as Placement;
    console.warn(`Invalid menu popover placement option. Fallback: ${placement}.`);
    mergedMenuPopover.placement = placement;
  }

  const mergedSubmenuPopover = mergedPopover.submenu;
  const defaultSubmenuPopover = defaultPopover.submenu;

  if (typeof mergedSubmenuPopover.arrow !== 'boolean') {
    const arrow = defaultSubmenuPopover.arrow;
    console.warn(`Invalid submenu popover arrow option. Fallback: ${arrow}.`);
    mergedSubmenuPopover.arrow = arrow;
  }

  if (!Array.isArray(mergedSubmenuPopover.middleware)) {
    const middlewares = defaultSubmenuPopover.middleware as Middleware[];
    console.warn(`Invalid submenu popover middleware option. Fallback: ${middlewares}.`);
    mergedSubmenuPopover.middleware = middlewares;
  }

  if (!PLACEMENTS.includes(mergedSubmenuPopover.placement)) {
    const placement = defaultSubmenuPopover.placement as Placement;
    console.warn(`Invalid submenu popover placement option. Fallback: ${placement}.`);
    mergedSubmenuPopover.placement = placement;
  }

  if (typeof mergedPopover.transformOrigin !== 'boolean') {
    const transformOrigin = defaultPopover.transformOrigin;
    console.warn(`Invalid popover transformOrigin option. Fallback: ${transformOrigin}.`);
    mergedPopover.transformOrigin = transformOrigin;
  }

  const { selector } = merged;

  for (const [key, value] of Object.entries(selector) as [keyof typeof selector, string][]) {
    const { selector } = merged;

    try {
      document.querySelector(selector[key]);
    } catch {
      console.warn(
        `Invalid ${key.replace(/[A-Z]/g, (c) => ` ${c.toLowerCase()}`)} selector. Fallback: '${value}'.`,
      );
      selector[key] = value;
    }
  }

  return merged;
}
