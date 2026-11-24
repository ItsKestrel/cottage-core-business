import { defineEnvVars } from '@sveltejs/kit/env';

export const variables = defineEnvVars({
	ALLOW_INSECURE_HTTP: {
		description: 'Set to "true" to allow non-secure cookies over plain HTTP on a LAN host.',
		schema: (value) => value === 'true'
	}
});
