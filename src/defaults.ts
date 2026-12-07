import { flip, offset, shift } from '@floating-ui/dom';
import type { MenuOptions as Options } from './types';

export const defaults = {
  animation: {
    duration: 300,
  },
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
} as const satisfies Options;
