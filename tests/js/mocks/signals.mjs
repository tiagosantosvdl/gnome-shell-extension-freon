// GObject-style signals, with the connectObject() helpers of GNOME Shell.
let nextId = 0;

export class Signals {
    connect(name, callback, owner = null) {
        this._handlers ??= new Map();
        nextId += 1;
        this._handlers.set(nextId, { name, callback, owner });
        return nextId;
    }

    // The last argument owns the handlers; destroying an actor removes them.
    connectObject(...args) {
        const owner = args.pop();
        if (owner === null || typeof owner !== 'object') throw new Error('connectObject() needs an owner');
        for (let i = 0; i < args.length; i += 2) this.connect(args[i], args[i + 1], owner);
    }

    disconnectObject(owner) {
        for (const [id, handler] of this._handlers ?? []) {
            if (handler.owner === owner) this._handlers.delete(id);
        }
    }

    disconnect(id) {
        if (!this._handlers?.delete(id)) throw new Error(`Unknown handler ${id}`);
    }

    // Handlers removed by an earlier handler of the same emission do not run.
    emit(name, ...args) {
        let result;
        for (const [id, handler] of [...(this._handlers ?? [])]) {
            if (handler.owner?.destroyed) {
                this._handlers.delete(id);
            } else if (handler.name === name && this._handlers.has(id)) {
                result = handler.callback(this, ...args);
            }
        }
        return result;
    }

    handlerCount(name = null) {
        return [...(this._handlers?.values() ?? [])]
            .filter(handler => !handler.owner?.destroyed && (name === null || handler.name === name)).length;
    }

    // Emits notify:: when a property changes, like a GObject property.
    static property(target, name, initial) {
        let value = initial;
        Object.defineProperty(target, name, {
            configurable: true,
            enumerable: true,
            get: () => value,
            set(next) {
                if (next === value) return;
                value = next;
                target.emit(`notify::${name.replaceAll('_', '-')}`);
            }
        });
    }
}
