import {Actor} from './actor.mjs';
import {PopupMenu} from './popup-menu.mjs';

export class Button extends Actor {
    constructor(alignment, name) {
        super();
        this.accessible_name = name;
        this.container = new Actor();
        this.container.add_child(this);
        this.menu = new PopupMenu();
        this.connect('destroy', () => {
            this.menu.destroy();
            this.container.destroy();
        });
    }
}
