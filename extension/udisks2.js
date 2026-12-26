// Modified by Tiago Santos since 2026-11-25 (see NOTICE).
import Gio from 'gi://Gio';

import {gioCall} from './asyncIo.js';
import Provider from './provider.js';
import {assignDevices} from './sensorLogic.js';

const NAME = 'org.freedesktop.UDisks2';
const DRIVE = 'org.freedesktop.UDisks2.Drive';
const ATA = 'org.freedesktop.UDisks2.Drive.Ata';

export default class Udisks2Util extends Provider {
    constructor(onUpdate) {
        super('UDisks2', onUpdate);
        this._manager = null;
    }

    // The object manager follows UDisks2: drives that come and go, and their
    // temperatures. Every reading takes the values it holds at that moment.
    async read(cancellable) {
        this._manager ??= await gioCall(
            done => Gio.DBusObjectManagerClient.new_for_bus(Gio.BusType.SYSTEM, Gio.DBusObjectManagerClientFlags.NONE,
                NAME, '/org/freedesktop/UDisks2', null, cancellable, done),
            result => Gio.DBusObjectManagerClient.new_for_bus_finish(result));

        const disks = this._manager.get_objects()
            .sort((a, b) => (a.get_object_path() < b.get_object_path() ? -1 : 1))
            .map(object => ({drive: object.get_interface(DRIVE), ata: object.get_interface(ATA)}))
            .filter(({drive, ata}) => drive && ata)
            .map(({drive, ata}) => ({
                label: this._property(drive, 'Model') || this._property(drive, 'Id') || 'Drive',
                kelvin: this._property(ata, 'SmartTemperature'),
            }))
            // 0 K means no data available
            .filter(({kelvin}) => kelvin > 0)
            .map(({label, kelvin}) => ({label, temp: kelvin - 273.15}));
        return {disks: assignDevices(disks, 'udisks2', 'drive')};
    }

    _property(proxy, name) {
        return proxy.get_cached_property(name)?.unpack() ?? null;
    }

    destroy() {
        super.destroy();
        this._manager = null;
    }
}
