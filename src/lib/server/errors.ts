export class ValidationError extends Error {
	fields: Record<string, string>;
	constructor(fields: Record<string, string>) {
		super(Object.values(fields).join('; ') || 'Validation failed');
		this.name = 'ValidationError';
		this.fields = fields;
	}
}
