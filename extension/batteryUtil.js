// Modified by Tiago Santos since 2026-11-25 (see NOTICE).
import {listNames, readText} from './asyncIo.js';
import Provider from './provider.js';
import {batteryPower} from './sensorLogic.js';

export default class BatteryUtil extends Provider {
    constructor(onUpdate) {
        super('battery', onUpdate);
        this._directory = '/sys/class/power_supply';
    }

    async read(cancellable) {
        const names = (await listNames(this._directory, cancellable)).filter(name => name.startsWith('BAT'));
        const battery = await Promise.all(names.map(async name => {
            const attribute = file => readText(`${this._directory}/${name}/${file}`, cancellable);
            // Some batteries expose only current_now and voltage_now.
            const power = batteryPower({
                power_now: await attribute('power_now'),
                current_now: await attribute('current_now'),
                voltage_now: await attribute('voltage_now'),
                status: await attribute('status'),
            });
            return power === null ? null : {label: `${name} Power`, power};
        }));
        return {battery: battery.filter(reading => reading !== null)};
    }
}
