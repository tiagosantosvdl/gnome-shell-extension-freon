import {Actor} from './actor.mjs';

export default {
    BoxLayout: class extends Actor {},
    Icon: class extends Actor {
        gicon = null;

        constructor(props) {
            super();
            Object.assign(this, props);
        }
    },
    Label: class extends Actor {
        #text = '';
        changes = 0;

        constructor(props) {
            super();
            Object.assign(this, props);
        }

        get text() {
            return this.#text;
        }

        set text(text) {
            this.assertAlive();
            if (typeof text !== 'string')
                throw new Error(`Not a text: ${text}`);
            this.#text = text;
            this.changes++;
        }
    },
};
