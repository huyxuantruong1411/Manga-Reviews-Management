export interface PaletteContextCommand {
	id: string;
	label: string;
	keywords?: string[];
	shortcut?: string[];
	url?: string;
	onSelect: () => void;
}

type Listener = () => void;

let currentCommands: PaletteContextCommand[] = [];
const listeners = new Set<Listener>();

export function setPaletteContextCommands(
	commands: PaletteContextCommand[],
): void {
	currentCommands = commands;
	for (const listener of listeners) {
		listener();
	}
}

export function getPaletteContextCommands(): PaletteContextCommand[] {
	return currentCommands;
}

export function subscribePaletteContextCommands(
	listener: Listener,
): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}
