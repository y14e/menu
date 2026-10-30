import type { Middleware } from '@floating-ui/dom';
import type { PLACEMENTS } from './constants';

export interface MenuOptions {
  animation: {
    duration: number;
  };
  delay: number;
  popover: {
    menu: MenuPopoverOptions;
    submenu: MenuPopoverOptions;
    transformOrigin: boolean;
  };
  selector: {
    checkboxItem: string;
    group: string;
    item: string;
    list: string;
    radioItem: string;
    trigger: string;
  };
}

interface MenuPopoverOptions {
  arrow: boolean;
  middleware: Middleware[];
  placement: Placement;
}

export type Placement = (typeof PLACEMENTS)[number];

export interface InternalOptions {
  readonly isSubmenu?: boolean;
}
