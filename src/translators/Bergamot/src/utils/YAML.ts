/** Small YAML subset used to create Bergamot's flat model configuration. */
export class YAML {
	public static parse(yaml: string) {
		const result: Record<string, string> = {};
		yaml.split('\n').forEach((line, index) => {
			if (!line.trim()) return;
			const match = line.match(/^\s*([A-Za-z0-9_][A-Za-z0-9_-]*):\s*(.*)$/);
			if (!match) throw new Error(`Could not parse YAML line ${index + 1}: ${line}`);
			result[match[1]] = match[2].trim();
		});
		return result;
	}

	public static stringify(data: Record<string, string | boolean | number>) {
		return Object.entries(data)
			.map(([key, value]) => `${key}: ${String(value)}\n`)
			.join('');
	}
}