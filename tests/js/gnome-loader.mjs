// Module hooks: GNOME imports resolve to mocks, the providers that extension.js
// imports to a stand-in, and extension sources load as ES modules.
const SHELL = 'resource:///org/gnome/shell';
const MOCKS = {
    'gi://Clutter': 'clutter.mjs',
    'gi://GLib': 'glib.mjs',
    'gi://GObject': 'gobject.mjs',
    'gi://Gio': 'gio.mjs',
    'gi://St': 'st.mjs',
    [`${SHELL}/extensions/extension.js`]: 'extension.mjs',
    [`${SHELL}/misc/util.js`]: 'util.mjs',
    [`${SHELL}/ui/main.js`]: 'main.mjs',
    [`${SHELL}/ui/panelMenu.js`]: 'panel-menu.mjs',
    [`${SHELL}/ui/popupMenu.js`]: 'popup-menu.mjs',
};

export function resolve(specifier, context, next) {
    if (specifier.startsWith('gi://') || specifier.startsWith('resource://')) {
        const file = MOCKS[specifier];
        if (!file)
            throw new Error(`No mock for ${specifier}`);
        return {url: new URL(`./mocks/${file}`, import.meta.url).href, shortCircuit: true};
    }
    const provider = /^\.\/(\w+Util|udisks2)\.js$/.exec(specifier);
    if (provider && context.parentURL.endsWith('/extension/extension.js'))
        return {url: new URL(`./mocks/provider.mjs?${provider[1]}`, import.meta.url).href, shortCircuit: true};
    return next(specifier, context);
}

export function load(url, context, next) {
    const source = url.includes('/extension/') && url.endsWith('.js');
    return next(url, source ? {...context, format: 'module'} : context);
}
