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
    menu?: MenuPopoverOptions;
    submenu?: MenuPopoverOptions;
    transformOrigin?: boolean;    // (default: true)
  };
  selector?: {
    checkboxItem?: string;        // (default: '[role="menuitemcheckbox"]')
    group?: string;               // (default: '[role="group"]')
    item?: string;                // (default: '[role^="menuitem"]')
    list?: string;                // (default: '[role="menu"]')
    radioItem?: string;           // (default: '[role="menuitemradio"]')
    trigger?: string;             // (default: '[data-menu-trigger]')
  };
}

// Defaults:
// popover.menu.placement: 'bottom-start'
// popover.submenu.placement: 'right-start'

interface MenuPopoverOptions {
  arrow?: boolean;                // (default: true)
  middleware?: Middleware[];      // (default: [flip(), offset(), shift()])
  placement?: Placement;
}
```

> [!NOTE]
> `Middleware` and `Placement` are provided by [Floating UI](https://floating-ui.com/). See the Floating UI docs for details.

### 📦 API

#### open

```ts
menu.open();
// => void
```

#### close

```ts
menu.open();
// => void
```

#### destroy

Destroys the menu instance and cleans up all event listeners and submenus.

```ts
menu.destroy(isForce);
// => Promise<void>
//
// isForce (optional): If true, skips waiting for animations to finish.
```

## Demo

https://y14e.github.io/menu-ts/

## Credits

* [Floating UI](https://floating-ui.com/)
