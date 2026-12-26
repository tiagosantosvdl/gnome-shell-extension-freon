// Modified by Tiago Santos since 2026-11-25 (see NOTICE).
import {parseLiquidctl} from './outputParsers.js';
import Provider from './provider.js';
import {assignDevices} from './sensorLogic.js';

export default class LiquidctlUtil extends Provider {
    constructor(onUpdate) {
        super('liquidctl', onUpdate);
        // It talks to its device in several steps; let it finish them.
        this._canKillAtStop = false;
    }

    async read(cancellable) {
        const program = await this.program('liquidctl', cancellable);
        const {output} = await this.run([program, 'status', '--json']);
        const readings = parseLiquidctl(output);
        return {...readings, temp: assignDevices(readings.temp, 'liquidctl', 'cooling')};
    }
}
