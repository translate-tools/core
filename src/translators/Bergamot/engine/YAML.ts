/**
 * Minimal YAML parser/serializer for Marian model configuration.
 * Imported from bergamot-translator and updated for strict TypeScript.
 */
export const YAML = {
	/**
	 * Parses top-level YAML key/value pairs into a dictionary of strings.
	 */
	parse(yaml: string): Record<string, string | boolean | number> {
		const out: Record<string, string | boolean | number> = {};

		yaml.split('\n').forEach((line, i) => {
			const match = /^\s*([A-Za-z0-9_][A-Za-z0-9_-]*):\s*(.*)$/.exec(line);
			if (match) {
				const key = match[1];
				out[key] = match[2].trim();
			} else if (line.trim()) {
				throw new Error(`Could not parse line ${i + 1}: "${line}"`);
			}
		});

		return out;
	},

	/**
	 * Serializes a flat dictionary into a YAML string.
	 */
	stringify(data: Record<string, string | number | boolean | string[]>): string {
		return Object.entries(data).reduce((str, [key, value]) => {
			let stringifiedValue: string;
			if (Array.isArray(value)) {
				stringifiedValue = value.map((val) => `\n  - ${val}`).join('');
			} else {
				stringifiedValue = `${value}`;
			}

			return `${str}${key}: ${stringifiedValue}\n`;
		}, '');
	},
};
