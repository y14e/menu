# menu.ts

WAI-ARIA compliant menu ([menu button](https://www.w3.org/WAI/ARIA/apg/patterns/menu-button/)) pattern implementation in TypeScript. Supports checkbox item, radio item and infinitely nested menus.

## Usage

```ts
import Menu from './menu';

new Menu(root, options);
// => Menu
//
// root: HTMLElement
// options (optional): MenuOptions

```

### 🪄 Options

```ts
interface MenuOptions {
  animation?: {
    duration?: number;            // ms (default: 300)
  };
  delay?: number;                 // ms (default: 200)
  popover?: {
    menu?: MenuPopoverOptions;    // (default: { arrow: true, middleware: [...], placement: 'bottom-start' })
    submenu?: MenuPopoverOptions; // (default: { arrow: true, middleware: [...], placement: 'right-start' })
    transformOrigin?: boolean;    // (default: true)
  };
  readonly selector?: {
    checkboxItem?: string;        // (default: '[role="menuitemcheckbox"]')
    group?: string;               // (default: '[role="group"]')
    item?: string;                // (default: '[role^="menuitem"]')
    list?: string;                // (default: '[role="menu"]')
    radioItem?: string;           // (default: '[role="menuitemradio"]')
    trigger?: string;             // (default: '[data-menu-trigger]')
  };
}

interface MenuPopoverOptions {
  arrow?: boolean;                // (default: true)
  middleware?: Middleware[];      // (default: [flip(), offset(), shift()])
  placement?: Placement;          // depends on menu/submenu
}
```

## Demo

https://y14e.github.io/menu-ts/

## Credits

* [Floating UI](https://floating-ui.com/)
