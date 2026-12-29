import type { Middleware, Placement } from '@floating-ui/dom';

export interface MenuOptions {
  delay: number;
  popover: {
    menu: MenuPopoverOptions;
    submenu: MenuPopoverOptions;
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
