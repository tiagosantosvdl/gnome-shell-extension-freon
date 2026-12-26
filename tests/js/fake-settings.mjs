// Memory-backed Gio.Settings with the keys, types, ranges and defaults of the
// real schema. notifyAll() is a `dconf update`: every key is reported, none
// changes.
import {readFileSync} from 'node:fs';

import {Signals} from './mocks/signals.mjs';

const XML = readFileSync(new URL('../../extension/schemas/org.gnome.shell.extensions.sensors.gschema.xml',
    import.meta.url), 'utf8');
const attribute = (tag, name) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];
const KEYS = new Map([...XML.matchAll(/<key\b([^>]*)>([\s\S]*?)<\/key>/g)].map(([, tag, body]) => {
    const range = body.match(/<range\b([^>]*)\/>/)?.[1];
    return [attribute(tag, 'name'), {
        type: attribute(tag, 'type'),
        value: JSON.parse(body.match(/<default>([\s\S]*?)<\/default>/)[1]),
        range: range ? [Number(attribute(range, 'min')), Number(attribute(range, 'max'))] : null,
    }];
}));

export class FakeSettings extends Signals {
    constructor(values = {}) {
        super();
        this.values = new Map(Object.entries(values));
        this.writes = [];
    }

    // A stored value outside of the range counts as not set.
    _read(key, type) {
        const {type: known, value, range} = KEYS.get(key) ?? {};
        if (!known || (type && known !== type))
            throw new Error(`No ${type} key ${key}`);
        const stored = this.values.get(key);
        const valid = stored !== undefined && !(range && (stored < range[0] || stored > range[1]));
        return structuredClone(valid ? stored : value);
    }

    // A change by the user or another program
    set(key, value) {
        this._read(key);
        this.values.set(key, structuredClone(value));
        this.emit(`changed::${key}`, key);
    }

    notifyAll() {
        for (const key of KEYS.keys())
            this.emit(`changed::${key}`, key);
    }

    get_boolean = key => this._read(key, 'b');
    get_int = key => this._read(key, 'i');
    get_strv = key => this._read(key, 'as');

    get_value(key) {
        const value = this._read(key);
        const text = JSON.stringify(value);
        return {text, unpack: () => value, equal: other => other.text === text};
    }

    set_strv(key, value) {
        this.writes.push(key);
        this.set(key, value);
    }
}
