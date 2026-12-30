import { SYNC_VERSION, type DeviceAction } from './types';

/**
 * An action as this version would have saved it, so work done before an update can still be sent.
 * Null when it was saved by a newer version than this one.
 */
export function upgradeAction(a: DeviceAction): DeviceAction | null {
	// Version 1 is the first. A change to what actions hold adds a step here, and a fixture.
	return a.version > SYNC_VERSION ? null : a;
}
