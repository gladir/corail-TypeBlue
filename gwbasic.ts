#!/usr/bin/env node
/*
 @name: gwbasic.ts
 @author: Sylvain Maltais (support@gladir.com)
 @created: 2026
 @website(https://www.gladir.com/corail-typeblue)
 @abstract(Target: TypeScript, Node.js)
*/

// Fait de ce fichier un module (ses noms restent locaux) ; cette ligne disparaît
// avec les types : Node.js l'accepte que le projet soit en CommonJS ou en ESM
export type {};

// ----- Système hôte ------------------------------------------------------------
// Aucune dépendance, pas même « @types/node » : les seules parties de Node.js
// utilisées par l'interpréteur sont déclarées ici.

interface Bytes {
	length: number;
	[index: number]: number;
	toString(encoding?: string, start?: number, end?: number): string;
	readUInt16LE(offset: number): number;
	readInt16LE(offset: number): number;
	readUInt32LE(offset: number): number;
	readFloatLE(offset: number): number;
	readDoubleLE(offset: number): number;
	writeUInt16LE(value: number, offset: number): number;
	writeFloatLE(value: number, offset: number): number;
	writeDoubleLE(value: number, offset: number): number;
}

interface HostBuffer {
	from(data: string, encoding: string): Bytes;
	alloc(size: number): Bytes;
	isBuffer(data: unknown): boolean;
}

interface HostStats {
	size: number;
	isDirectory(): boolean;
	isFile(): boolean;
}

interface HostFs {
	constants: { O_RDONLY: number; O_NONBLOCK: number; W_OK: number };
	openSync(path: string | Bytes, flags: string | number): number;
	closeSync(fd: number): void;
	readSync(fd: number, buffer: Bytes, offset: number, length: number, position: number | null): number;
	writeSync(fd: number, data: Bytes, offset?: number, length?: number, position?: number): number;
	appendFileSync(path: string, data: Bytes): void;
	writeFileSync(path: Bytes, data: Bytes): void;
	readFileSync(path: Bytes): Bytes;
	existsSync(path: Bytes): boolean;
	statSync(path: Bytes): HostStats;
	fstatSync(fd: number): HostStats;
	statfsSync?(path: string): { bavail: number; bsize: number };
	accessSync(path: Bytes, mode: number): void;
	readdirSync(path: Bytes, options: { encoding: 'buffer' }): Bytes[];
	unlinkSync(path: Bytes): void;
	renameSync(from: Bytes, to: Bytes): void;
	mkdirSync(path: Bytes): void;
	rmdirSync(path: Bytes): void;
}

interface HostPath {
	dirname(path: string): string;
	basename(path: string): string;
}

interface HostTty {
	isatty(fd: number): boolean;
}

interface HostChildProcess {
	spawnSync(command: string, args: string[], options: { stdio: 'inherit' }): unknown;
	spawnSync(command: string, options: { shell: boolean; stdio: 'inherit' }): unknown;
}

interface HostProcess {
	platform: string;
	argv: string[];
	env: { [name: string]: string | undefined };
	stdin: { setRawMode(on: boolean): void };
	stdout: { columns?: number };
	cwd(): string;
	chdir(directory: string): void;
	exit(code: number): never;
	getBuiltinModule(name: string): unknown;
}

/** Erreur d'un appel système. */
interface SystemError {
	code?: string;
}

interface Utf8Decoder {
	decode(data: Bytes): string;
}

const process = (globalThis as unknown as { process: HostProcess }).process;
const fs = process.getBuiltinModule('fs') as HostFs;
const path = process.getBuiltinModule('path') as HostPath;
const tty = process.getBuiltinModule('tty') as HostTty;
const childProcess = process.getBuiltinModule('child_process') as HostChildProcess;
const Buffer = (process.getBuiltinModule('buffer') as { Buffer: HostBuffer }).Buffer;
const TextDecoder = (process.getBuiltinModule('util') as {
	TextDecoder: new (label: string, options: { fatal: boolean; ignoreBOM: boolean }) => Utf8Decoder
}).TextDecoder;

// ----- Types de l'interpréteur ---------------------------------------------------

/** Type BASIC : entier, simple précision, double précision ou chaîne. */
type VarType = '%' | '!' | '#' | '$';
type Value = number | string;

/** Fichier ouvert par OPEN. */
interface OpenFile {
	fd: number;
	mode: string;        // I, O, A ou R
	col: number;
	cnt: number;
	look: string | null; // Caractère lu d'avance
	len: number;         // Longueur d'enregistrement
	buf: string;         // Tampon FIELD
	rec: number;
	eof: boolean;
	pos: number;
	inBuf: Bytes | null;
	inPos: number;
	inLen: number;
}

/** Zone de tampon d'accès direct liée à une variable par FIELD. */
interface Field {
	f: number;
	ofs: number;
	len: number;
	ref: Ref;
}

interface ForFrame {
	ref: Ref;
	id: string;
	lim: number;
	stp: number;
	lp: number;
	pos: number;
}

interface GosubFrame {
	lp: number;
	pos: number;
	for: number;
	while: number;
	jmp: boolean;
	ev: number;
}

interface NumberScan {
	ok: boolean;
	x: number;
	t: VarType;
	p: number;
}

const VERSION = '0.83';
const MAX_LINE = 2000;
const MAX_FILE = 15;
const MAX_DIM = 8;
const MAX_FOR = 32;
const MAX_GOSUB = 100;
const MAX_WHILE = 32;
const MAX_PARM = 8;
const MAX_NUM = 1.701411834604692E+38;

/*
 Les chaînes de l'interpréteur sont des chaînes d'octets (un caractère de 0 à
 255 par octet, encodage « latin1 » de Node.js), comme sous DOS.
*/

// Texte JavaScript (Unicode) vers chaîne d'octets UTF-8
const U = (s: string): string => Buffer.from(s, 'utf8').toString('latin1');
// Chaîne d'octets vers Buffer (données et noms de fichiers)
const B = (s: string): Bytes => Buffer.from(s, 'latin1');

// Table des mots réservés : les index 1 à 116 correspondent aux jetons $81 à
// $F4 du GW-BASIC, 128 à 164 aux jetons $FF81 à $FFA5, 165 à 204 aux jetons
// $FE81 à $FEA8 et 205 à 215 aux jetons $FD81 à $FD8B.
const KW = [
	'',
	'END', 'FOR', 'NEXT', 'DATA', 'INPUT', 'DIM', 'READ', 'LET', 'GOTO', 'RUN', 'IF', 'RESTORE',
	'GOSUB', 'RETURN', 'REM', 'STOP', 'PRINT', 'CLEAR', 'LIST', 'NEW', 'ON', 'WAIT', 'DEF', 'POKE',
	'CONT', '', '', 'OUT', 'LPRINT', 'LLIST', '', 'WIDTH', 'ELSE', 'TRON', 'TROFF', 'SWAP',
	'ERASE', 'EDIT', 'ERROR', 'RESUME', 'DELETE', 'AUTO', 'RENUM', 'DEFSTR', 'DEFINT', 'DEFSNG',
	'DEFDBL', 'LINE', 'WHILE', 'WEND', 'CALL', '', '', '', 'WRITE', 'OPTION', 'RANDOMIZE', 'OPEN',
	'CLOSE', 'LOAD', 'MERGE', 'SAVE', 'COLOR', 'CLS', 'MOTOR', 'BSAVE', 'BLOAD', 'SOUND', 'BEEP',
	'PSET', 'PRESET', 'SCREEN', 'KEY', 'LOCATE', '', 'TO', 'THEN', 'TAB(', 'STEP', 'USR', 'FN',
	'SPC(', 'NOT', 'ERL', 'ERR', 'STRING$', 'USING', 'INSTR', '', 'VARPTR', 'CSRLIN', 'POINT',
	'OFF', 'INKEY$', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', 'AND', 'OR',
	'XOR', 'EQV', 'IMP', 'MOD', '', 'HELP', 'SLEEP', 'CAT', 'CLR', 'LTRIM$', 'RTRIM$', 'TRIM$', '',
	'', '', '', 'LEFT$', 'RIGHT$', 'MID$', 'SGN', 'INT', 'ABS', 'SQR', 'RND', 'SIN', 'LOG', 'EXP',
	'COS', 'TAN', 'ATN', 'FRE', 'INP', 'POS', 'LEN', 'STR$', 'VAL', 'ASC', 'CHR$', 'PEEK',
	'SPACE$', 'OCT$', 'HEX$', 'LPOS', 'CINT', 'CSNG', 'CDBL', 'FIX', 'PEN', 'STICK', 'STRIG',
	'EOF', 'LOC', 'LOF', 'FILES', 'FIELD', 'SYSTEM', 'NAME', 'LSET', 'RSET', 'KILL', 'PUT', 'GET',
	'RESET', 'COMMON', 'CHAIN', 'DATE$', 'TIME$', 'PAINT', 'COM', 'CIRCLE', 'DRAW', 'PLAY',
	'TIMER', 'ERDEV', 'IOCTL', 'CHDIR', 'MKDIR', 'RMDIR', 'SHELL', 'ENVIRON', 'VIEW', 'WINDOW',
	'PMAP', 'PALETTE', 'LCOPY', 'CALLS', '', '', '', 'PCOPY', '', 'LOCK', 'UNLOCK', 'CVI', 'CVS',
	'CVD', 'MKI$', 'MKS$', 'MKD$', '', '', '', '', 'EXTERR'
];

// Messages d'erreur (numéros identiques à ceux du GW-BASIC)
const ERRMSG = [
	'',
	'NEXT sans FOR', 'Erreur de syntaxe', 'RETURN sans GOSUB', 'Plus de DATA',
	'Appel de fonction illégal', 'Dépassement de capacité', 'Mémoire insuffisante',
	'Numéro de ligne indéfini', 'Indice hors limites', 'Définition en double', 'Division par zéro',
	'Illégal en mode direct', 'Types incompatibles', "Plus d'espace pour les chaînes",
	'Chaîne trop longue', 'Formule de chaîne trop complexe', 'Impossible de continuer',
	'Fonction utilisateur non définie', 'Pas de RESUME', 'RESUME sans erreur', '',
	'Opérande manquant', 'Débordement du tampon de ligne', 'Délai du périphérique dépassé',
	'Défaillance du périphérique', 'FOR sans NEXT', 'Plus de papier', '', 'WHILE sans WEND',
	'WEND sans WHILE', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '',
	'Débordement de FIELD', 'Erreur interne', 'Mauvais numéro de fichier', 'Fichier introuvable',
	'Mauvais mode de fichier', 'Fichier déjà ouvert', '', "Erreur d'E/S du périphérique",
	'Le fichier existe déjà', '', '', 'Disque plein', 'Lecture au-delà de la fin',
	"Mauvais numéro d'enregistrement", 'Mauvais nom de fichier', '',
	'Instruction directe dans le fichier', 'Trop de fichiers', 'Périphérique non disponible',
	'Débordement du tampon de communication', 'Permission refusée', 'Disque pas prêt',
	'Erreur de support du disque', 'Fonction avancée', 'Renommage entre disques',
	"Erreur d'accès chemin/fichier", 'Chemin introuvable'
];

const kEND = 1, kFOR = 2, kNEXT = 3, kDATA = 4, kINPUT = 5, kDIM = 6, kREAD = 7, kLET = 8,
	kGOTO = 9, kRUN = 10, kIF = 11, kRESTORE = 12, kGOSUB = 13, kRETURN = 14, kREM = 15,
	kSTOP = 16, kPRINT = 17, kCLEAR = 18, kLIST = 19, kNEW = 20, kON = 21, kWAIT = 22, kDEF = 23,
	kPOKE = 24, kCONT = 25, kOUT = 28, kLPRINT = 29, kLLIST = 30, kWIDTH = 32, kELSE = 33,
	kTRON = 34, kTROFF = 35, kSWAP = 36, kERASE = 37, kEDIT = 38, kERROR = 39, kRESUME = 40,
	kDELETE = 41, kAUTO = 42, kRENUM = 43, kLINE = 48, kWHILE = 49, kWEND = 50, kCALL = 51,
	kWRITE = 55, kOPTION = 56, kRANDOMIZE = 57, kOPEN = 58, kCLOSE = 59, kLOAD = 60, kMERGE = 61,
	kSAVE = 62, kCOLOR = 63, kCLS = 64, kMOTOR = 65, kBSAVE = 66, kBLOAD = 67, kSOUND = 68,
	kBEEP = 69, kPSET = 70, kPRESET = 71, kSCREEN = 72, kKEY = 73, kLOCATE = 74, kTO = 76,
	kTHEN = 77, kTAB = 78, kSTEP = 79, kUSR = 80, kFN = 81, kSPC = 82, kNOT = 83, kERL = 84,
	kERR = 85, kSTRING = 86, kUSING = 87, kINSTR = 88, kVARPTR = 90, kCSRLIN = 91, kPOINT = 92,
	kOFF = 93, kINKEY = 94, kAND = 110, kOR = 111, kXOR = 112, kEQV = 113, kIMP = 114, kMOD = 115,
	kHELP = 117, kSLEEP = 118, kCAT = 119, kCLR = 120, kLTRIM = 121, kTRIM = 123, kLEFT = 128,
	kRIGHT = 129, kMID = 130, kRND = 135, kFRE = 142, kLEN = 145, kVAL = 147, kHEX = 153,
	kPEN = 159, kSTRIG = 161, kFILES = 165, kFIELD = 166, kSYSTEM = 167, kNAME = 168, kLSET = 169,
	kRSET = 170, kKILL = 171, kPUT = 172, kGET = 173, kRESET = 174, kCOMMON = 175, kCHAIN = 176,
	kDATE = 177, kTIME = 178, kPAINT = 179, kCOM = 180, kCIRCLE = 181, kDRAW = 182, kPLAY = 183,
	kTIMER = 184, kERDEV = 185, kIOCTL = 186, kCHDIR = 187, kMKDIR = 188, kRMDIR = 189,
	kSHELL = 190, kENVIRON = 191, kVIEW = 192, kWINDOW = 193, kPMAP = 194, kPALETTE = 195,
	kLCOPY = 196, kCALLS = 197, kPCOPY = 201, kLOCK = 203, kUNLOCK = 204, kMKI = 208,
	kEXTERR = 215;

const MSG_BREAK = U('Interrompu');
const MSG_AT_LINE = U(' à la ligne ');

// Raccourcis Alt+lettre (code de balayage) vers un mot réservé
const ALT_KEY: { [scan: number]: number } = {
	17: kWIDTH, 18: kELSE, 19: kRUN, 20: kTHEN, 22: kUSING, 23: kINPUT, 24: kOPEN, 25: kPRINT,
	30: kAUTO, 31: kSCREEN, 32: kDELETE, 33: kFOR, 34: kGOTO, 35: kHEX, 37: kKEY, 38: kLOCATE,
	45: kXOR, 46: kCOLOR, 47: kVAL, 48: kBSAVE, 49: kNEXT, 50: kMOTOR
};

const SIZES: { [type: string]: number } = { '%': 2, '!': 4, '#': 8, '$': 4 };

/** Erreur BASIC : « code » est le numéro d'erreur. */
class GwError {
	code: number;
	constructor(code: number) { this.code = code; }
}

/** Fin de l'entrée clavier : on quitte l'interpréteur. */
class GwExit {}

let storeSerial = 0;

/** Ensemble de valeurs adressables (variables simples ou tableau). */
class Store {
	id: number;
	d: Map<string | number, Value>;
	type: VarType;
	dim: number[];
	count: number;

	constructor() {
		this.id = ++storeSerial;
		this.d = new Map();
		this.type = '!';    // Tableaux seulement
		this.dim = [];      // Tableaux seulement
		this.count = 0;     // Tableaux seulement
	}
}

/** Référence à une variable ou à un élément de tableau. */
class Ref {
	s: Store;
	k: string | number;
	t: VarType;

	constructor(s: Store, k: string | number, t: VarType) {
		this.s = s;
		this.k = k;
		this.t = t;
	}

	get(): Value {
		const v = this.s.d.get(this.k);
		if (v !== undefined) return v;
		return this.t === '$' ? '' : 0;
	}

	set(v: Value) { this.s.d.set(this.k, v); }

	id() { return this.s.id + ':' + this.k; }
}

// ----- Utilitaires -------------------------------------------------------------

const isDigitC = (c: string): boolean => c >= '0' && c <= '9';
const isAlpha = (c: string): boolean => c >= 'A' && c <= 'Z';
const isName = (c: string): boolean => isAlpha(c) || isDigitC(c) || c === '.';
const upC = (c: string): string => (c >= 'a' && c <= 'z') ? c.toUpperCase() : c;
const upper = (s: string): string => s.replace(/[a-z]+/g, (m: string) => m.toUpperCase());
const rep = (c: string, n: number): string => c.repeat(Math.max(0, Math.min(255, Math.trunc(n))));
const lt = (s: string): string => s.replace(/^[ \t]+/, '');
const rt = (s: string): string => s.replace(/[ \t]+$/, '');
const copy = (s: string, start: number, len = 255): string => s.substr(Math.max(start, 1) - 1, Math.max(0, len));
const sng = Math.fround;

function roundI(x: number): number {
	if (x > 9.0E18) return 9.0E18;
	if (x < -9.0E18) return -9.0E18;
	return x >= 0 ? Math.floor(x + 0.5) : -Math.floor(0.5 - x);
}

const word = (x: number): number => Number(BigInt.asUintN(16, BigInt(roundI(x) || 0)));
const tokStr = (k: number): string => k <= 126 ? String.fromCharCode(0x80 + k) : '\xFF' + String.fromCharCode(k);
const spaces = (s: string): number => (/^ */).exec(s)![0].length;

const sleepCell = new Int32Array(new SharedArrayBuffer(4));
/** Attente synchrone. */
function sleepMs(ms: number) { if (ms > 0) Atomics.wait(sleepCell, 0, 0, ms); }

/** Écriture synchrone sur la sortie standard. */
function emit(data: string | Bytes) {
	const buf = typeof data === 'string' ? Buffer.from(data, 'utf8') : data;
	let done = 0;
	while (done < buf.length) {
		try {
			done += fs.writeSync(1, buf, done, buf.length - done);
		} catch (e) {
			const code = (e as SystemError).code;
			if (code === 'EAGAIN') sleepMs(2);
			else if (code === 'EPIPE') process.exit(0);
			else throw e;
		}
	}
}

const utf8Decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const CP437 = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐' +
	'└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ ';

/** Octets vers Unicode : UTF-8 si valide, sinon page de code 437 (programmes DOS). */
function toText(s: string): string {
	if (!/[\x80-\xFF]/.test(s)) return s;
	try {
		return utf8Decoder.decode(B(s));
	} catch (e) {
		return s.replace(/[\x80-\xFF]/g, (c: string) => CP437[c.charCodeAt(0) - 128]);
	}
}

// ----- Clavier -------------------------------------------------------------------

const ESC_KEYS: { [sequence: string]: string } = {
	'[A': '\0H', '[B': '\0P', '[C': '\0M', '[D': '\0K', '[H': '\0G', '[F': '\0O',
	'OA': '\0H', 'OB': '\0P', 'OC': '\0M', 'OD': '\0K', 'OH': '\0G', 'OF': '\0O',
	'[1~': '\0G', '[4~': '\0O', '[2~': '\0R', '[3~': '\0S',
	'OP': '\0;', 'OQ': '\0<', 'OR': '\0=', 'OS': '\0>',
	'[11~': '\0;', '[12~': '\0<', '[13~': '\0=', '[14~': '\0>',
	'[15~': '\0?', '[17~': '\0@', '[18~': '\0A', '[19~': '\0B', '[20~': '\0C', '[21~': '\0D'
};
const ALT_SCAN: { [letter: string]: number } = {};
([['qwertyuiop', 16], ['asdfghjkl', 30], ['zxcvbnm', 44]] as [string, number][]).forEach(([row, base]) => {
	for (let i = 0; i < row.length; i++) ALT_SCAN[row[i]] = base + i;
});

/** Convertit les octets d'un terminal en touches (les touches étendues : « \0x »). */
function mapKeys(s: string): string[] {
	const keys: string[] = [];
	for (let i = 0; i < s.length; i++) {
		const c = s[i];
		if (c === '\x1B' && i + 1 < s.length) {
			const m = (/^(\[[0-9;]*[A-Za-z~]|O[A-Za-z])/).exec(s.substr(i + 1, 12));
			if (m) {
				if (ESC_KEYS[m[1]]) keys.push(ESC_KEYS[m[1]]);
				i += m[1].length;
				continue;
			}
			if (ALT_SCAN[s[i + 1]] !== undefined) {
				keys.push('\0' + String.fromCharCode(ALT_SCAN[s[++i]]));
				continue;
			}
		}
		if (c === '\n') keys.push('\r');
		else if (c === '\x7F') keys.push('\x08');
		else keys.push(c);
	}
	return keys;
}

/**
 * Entrée clavier. Sur un terminal Unix, la lecture se fait touche par touche
 * et sans blocage ; sinon (redirection, tube, Windows) elle se fait par
 * lectures bloquantes de l'entrée standard.
 */
class Keyboard {
	isTTY: boolean;
	fd: number;
	raw: boolean;
	buf: Bytes;
	pending: string;

	constructor() {
		this.isTTY = tty.isatty(0);
		this.fd = -1;
		this.raw = false;
		this.buf = Buffer.alloc(4096);
		this.pending = '';
		if (this.isTTY && tty.isatty(1) && process.platform !== 'win32') {
			try {
				this.fd = fs.openSync('/dev/tty', fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
			} catch (e) {
				this.fd = -1;
			}
		}
	}

	get interactive() { return this.fd >= 0; }

	setRaw(on: boolean) {
		if (!this.interactive || on === this.raw) return;
		process.stdin.setRawMode(on);
		this.raw = on;
	}

	/** Touches disponibles, sans attendre (terminal interactif seulement). */
	read() {
		if (!this.interactive) return [];
		let n = 0;
		try {
			n = fs.readSync(this.fd, this.buf, 0, this.buf.length, null);
		} catch (e) {
			if ((e as SystemError).code !== 'EAGAIN') throw e;
		}
		return n > 0 ? mapKeys(this.buf.toString('latin1', 0, n)) : [];
	}

	fill() {
		let n;
		for (;;) {
			try {
				n = fs.readSync(0, this.buf, 0, this.buf.length, null);
				break;
			} catch (e) {
				const code = (e as SystemError).code;
				if (code === 'EAGAIN') sleepMs(5);
				else if (code === 'EOF') return false;
				else throw e;
			}
		}
		if (n <= 0) return false;
		this.pending += this.buf.toString('latin1', 0, n);
		return true;
	}

	/** Un octet de l'entrée standard, ou null à la fin. */
	byte(): string | null {
		if (this.pending === '' && !this.fill()) return null;
		const c = this.pending[0];
		this.pending = this.pending.slice(1);
		return c;
	}

	/** Une ligne de l'entrée standard, ou null à la fin. */
	line(): string | null {
		let p;
		while ((p = this.pending.indexOf('\n')) < 0) {
			if (!this.fill()) {
				if (this.pending === '') return null;
				p = this.pending.length;
				break;
			}
		}
		const s = this.pending.slice(0, p);
		this.pending = this.pending.slice(p + 1);
		return s.replace(/\r+$/, '');
	}
}

// ----- Conversion en jetons (comme le « cruncher » du GW-BASIC) ----------------

/** Retourne [jeton, longueur] du mot réservé à la position i. */
function matchKW(s: string, i: number): [number, number] {
	const len = s.length;
	const up = (j: number) => j < len ? upC(s[j]) : '\0';
	if (i + 4 < len && up(i) === 'G' && up(i + 1) === 'O' && s[i + 2] === ' ') {
		let j = i + 2;
		while (j + 1 < len && s[j] === ' ') j++;
		const c = up(j + 1);
		if (up(j) === 'T' && c === 'O') return [kGOTO, j + 2 - i];
		if (up(j) === 'S' && c === 'U' && up(j + 2) === 'B') return [kGOSUB, j + 3 - i];
	}
	for (let k = 1; k < KW.length; k++) {
		const w = KW[k];
		const n = w.length;
		if (n === 0 || i + n > len || upper(s.substr(i, n)) !== w) continue;
		if (w[n - 1] === '(' || k === kFN || k === kUSR || i + n >= len || !isName(up(i + n))) {
			return [k, n];
		}
	}
	return [0, 0];
}

function crunch(s: string): string {
	let r = '';
	let i = 0;
	const len = s.length;
	let inQ = false, lit = false, dataM = false;
	while (i < len) {
		let c = s[i];
		const u = upC(c);
		if (lit) r += c;
		else if (c === '"') { inQ = !inQ; r += c; }
		else if (inQ) r += c;
		else if (dataM) { r += c; if (c === ':') dataM = false; }
		else if (c === "'") { lit = true; r += c; }
		else if (c === '?') r += tokStr(kPRINT);
		else if (isAlpha(u)) {
			const [k, l] = matchKW(s, i);
			if (k > 0) {
				r += tokStr(k);
				i += l;
				if (k === kREM) lit = true;
				if (k === kDATA) dataM = true;
				continue;
			}
			while (i < len && isName(upC(s[i]))) r += upC(s[i++]);
			continue;
		} else if (isDigitC(c) || c === '.') {
			while (i < len && (isDigitC(s[i]) || s[i] === '.')) r += s[i++];
			const e = i < len ? upC(s[i]) : '';
			if (i + 1 < len && (e === 'E' || e === 'D') && '0123456789+-'.includes(s[i + 1])) {
				r += e + s[i + 1];
				i += 2;
				while (i < len && isDigitC(s[i])) r += s[i++];
			}
			continue;
		} else if (c === '&') {
			r += c;
			i++;
			while (i < len && '0123456789ABCDEFHO'.includes(upC(s[i]))) r += upC(s[i++]);
			continue;
		} else if (c.charCodeAt(0) < 0x80) r += c;
		i++;
	}
	return r.substr(0, 255);
}

/** Conversion inverse, pour LIST et SAVE. */
function detok(s: string): string {
	let r = '';
	const len = s.length;
	let inQ = false, lit = false, dataM = false;
	for (let i = 0; i < len; i++) {
		const c = s[i];
		if (lit) r += c;
		else if (c === '"') { inQ = !inQ; r += c; }
		else if (inQ) r += c;
		else if (dataM) { r += c; if (c === ':') dataM = false; }
		else if (c === "'") { lit = true; r += c; }
		else if (c >= '\x81') {
			let t;
			if (c === '\xFF') t = ++i < len ? s.charCodeAt(i) : 0;
			else t = c.charCodeAt(0) - 0x80;
			if (KW[t] !== undefined) r += KW[t];
			if (t === kREM) lit = true;
			if (t === kDATA) dataM = true;
		} else r += c;
	}
	return r;
}

// ----- Nombres -------------------------------------------------------------------

function maxT(a: VarType, b: VarType): VarType {
	if (a === '#' || b === '#') return '#';
	return (a === '!' || b === '!') ? '!' : '%';
}

/**
 * Conversion d'un nombre en texte selon les règles du GW-BASIC : 7 chiffres
 * en simple précision, 16 en double précision.
 */
function numToStr(x: number, t: VarType): string {
	const neg = x < 0;
	if (neg) x = -x;
	let s;
	if (t === '%') s = String(roundI(x));
	else if (x === 0) s = '0';
	else {
		const p = t === '#' ? 16 : 7;
		// 18 chiffres significatifs : x = 0,D x 10^(e+1)
		const [mantisse, exposant] = x.toExponential(17).split('e');
		let d = mantisse.replace('.', '');
		let e = parseInt(exposant, 10);
		if (d.length > p) {
			const up = d[p] >= '5';
			d = d.substr(0, p);
			if (up) {
				const a = d.split('');
				let i = p - 1;
				while (i >= 0 && a[i] === '9') a[i--] = '0';
				if (i < 0) {
					d = ('1' + a.join('')).substr(0, p);
					e++;
				} else {
					a[i] = String(Number(a[i]) + 1);
					d = a.join('');
				}
			}
		}
		d = d.replace(/0+$/, '') || '0';
		const n = d.length;
		const k = e + 1;
		if (k > p || (k <= 0 && n - k > p)) {
			s = d[0];
			if (n > 1) s += '.' + d.substr(1);
			s += (t === '#' ? 'D' : 'E') + (k < 1 ? '-' : '+') + String(Math.abs(k - 1)).padStart(2, '0');
		} else if (k <= 0) s = '.' + '0'.repeat(-k) + d;
		else if (n <= k) s = d + '0'.repeat(k - n);
		else s = d.substr(0, k) + '.' + d.substr(k);
	}
	return (neg ? '-' : ' ') + s;
}

const numBase = (l: number, b: number): string => l.toString(b).toUpperCase();

function toFixed(x: number, n: number): string {
	if (!(x >= 1e21)) return x.toFixed(n);
	return BigInt(x).toString() + (n > 0 ? '.' + '0'.repeat(n) : '');
}

/** Un champ numérique de PRINT USING. */
function fmtNum(x: number, b: number, a: number, fl: number): string {
	const neg = x < 0;
	x = Math.abs(x);
	const i = Math.max(0, a);
	const w = b + a + 1 + ((fl & 2) ? 1 : 0) + ((fl & 97) ? 1 : 0) + ((fl & 16) ? 4 : 0);
	let e = 0, dg = 0;
	if (fl & 16) {
		dg = b;
		if (!(fl & 97)) dg--;
		if (x !== 0) {
			const p10 = (n: number) => Math.pow(10, n);
			e = Math.trunc(Math.log(x) / Math.log(10)) - dg + 1;
			let m = x / p10(e);
			while (m >= p10(dg)) { m /= 10; e++; }
			while (m < p10(dg - 1) && dg > 0) { m *= 10; e--; }
			m = Math.floor(m * p10(i) + 0.5) / p10(i);
			if (m >= p10(dg)) { m /= 10; e++; }
			x = m;
		}
	}
	let s = toFixed(x, Math.min(50, i));
	let p = s.indexOf('.');
	if (a < 0 && p >= 0) s = s.substr(0, p);
	if ((b === 0 || ((fl & 16) && dg === 0)) && s.substr(0, 2) === '0.') s = s.substr(1);
	if (fl & 8) {
		p = s.indexOf('.');
		const dec = p < 0 ? '' : s.substr(p);
		if (p >= 0) s = s.substr(0, p);
		s = s.replace(/\B(?=(?:.{3})+$)/g, ',') + dec;
	}
	if (fl & 16) s += 'E' + (e < 0 ? '-' : '+') + String(Math.abs(e)).padStart(2, '0');
	if (fl & 2) s = '$' + s;
	let d = '';
	if (neg) d = '-';
	else if (fl & 33) d = '+';
	else if (fl & 64) d = ' ';
	s = (fl & 96) ? s + d : d + s;
	if (s.length > w) return '%' + s;
	return rep((fl & 4) ? '*' : ' ', w - s.length) + s;
}

// Nombres au format binaire de Microsoft (CVS, MKS$, programmes en jetons)
function mbfToNum(s: string, n: number): number {
	const e = s.charCodeAt(n);
	if (e === 0) return 0;
	let m = 0;
	for (let i = 0; i < n; i++) {
		m = (m + (i === n - 1 ? (s.charCodeAt(i) | 0x80) : s.charCodeAt(i))) / 256;
	}
	m *= Math.pow(2, e - 128);
	return (s.charCodeAt(n - 1) & 0x80) ? -m : m;
}

function numToMbf(x: number, n: number): string {
	const s: number[] = new Array(n + 1).fill(0);
	const str = () => String.fromCharCode(...s);
	if (x === 0) return str();
	const neg = x < 0;
	x = Math.abs(x);
	let e = 128;
	while (x >= 1) { x /= 2; e++; }
	while (x < 0.5) { x *= 2; e--; }
	if (e > 0 && e < 256) {
		for (let i = n - 1; i >= 0; i--) {
			x *= 256;
			const b = Math.trunc(x);
			x -= b;
			s[i] = b;
		}
		s[n - 1] = (s[n - 1] & 0x7F) | (neg ? 0x80 : 0);
		s[n] = e;
	}
	return str();
}

// Accès aux octets des éléments d'un tableau numérique
const scratch = Buffer.alloc(8);
const PACK: { [type: string]: [(v: number) => unknown, () => number, number] } = {
	'%': [(v: number) => scratch.writeUInt16LE(v & 0xFFFF, 0), () => scratch.readInt16LE(0), 2],
	'!': [(v: number) => scratch.writeFloatLE(v, 0), () => scratch.readFloatLE(0), 4],
	'#': [(v: number) => scratch.writeDoubleLE(v, 0), () => scratch.readDoubleLE(0), 8]
};

// ----- Fichiers ------------------------------------------------------------------

/** Code d'erreur BASIC selon la cause d'un échec d'accès au système. */
function ioError(name: string): number {
	const dir = path.dirname(name);
	const stat = (n: string) => { try { return fs.statSync(B(n)); } catch (e) { return null; } };
	const d = stat(dir);
	if (!d || !d.isDirectory()) return 76;
	const f = stat(name);
	if (f && f.isDirectory()) return 75;
	if (!f) {
		try {
			fs.accessSync(B(dir), fs.constants.W_OK);
			return 53;
		} catch (e) {
			return 70;
		}
	}
	return 70;
}

const exists = (name: string): boolean => name !== '' && fs.existsSync(B(name));

function isDir(name: string): boolean {
	try { return fs.statSync(B(name)).isDirectory(); } catch (e) { return false; }
}

function isFile(name: string): boolean {
	try { return fs.statSync(B(name)).isFile(); } catch (e) { return false; }
}

function listDir(dir: string): string[] {
	try {
		return fs.readdirSync(B(dir), { encoding: 'buffer' }).map(n => n.toString('latin1')).sort();
	} catch (e) {
		return [];
	}
}

/** Sous DOS les noms ne tiennent pas compte de la casse. */
function findFile(name: string): string {
	if (exists(name)) return name;
	const dir = path.dirname(name);
	const base = path.basename(name).toUpperCase();
	const found = listDir(dir).find(n => n.toUpperCase() === base);
	return found === undefined ? name : dir + '/' + found;
}

/** Fichiers correspondant à un nom DOS avec jokers : liste de [nom, chemin]. */
function matchFiles(pattern: string): [string, string][] {
	pattern = pattern.replace(/\\/g, '/');
	if (isDir(pattern)) pattern = pattern.replace(/\/+$/, '') + '/*';
	const p = pattern.lastIndexOf('/');
	const dir = p < 0 ? '.' : (p === 0 ? '/' : pattern.substr(0, p));
	let mask = p < 0 ? pattern : pattern.substr(p + 1);
	if (mask === '*.*') mask = '*';
	const re = new RegExp('^' + mask.replace(/[.+^${}()|[\]\\]/g, '\\$&')
		.replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'i');
	const prefix = p < 0 ? '' : dir.replace(/\/+$/, '') + '/';
	return listDir(dir).filter(n => re.test(n)).map(n => [n, prefix + n] as [string, string]);
}

const addExt = (s: string): string => (/\.[^.\\/:]*$/).test(s) ? s : s + '.BAS';

/** Couleur RVB d'une des 64 couleurs EGA. */
function egaColor(v: number): string {
	const r = ((v >> 2) & 1) * 170 + ((v >> 5) & 1) * 85;
	const g = ((v >> 1) & 1) * 170 + ((v >> 4) & 1) * 85;
	const b = (v & 1) * 170 + ((v >> 3) & 1) * 85;
	return r + ';' + g + ';' + b;
}

/** Séquence ANSI d'une couleur DOS. */
function ansiColor(c: number, base: number): number {
	const map = [0, 4, 2, 6, 1, 5, 3, 7];
	return base + map[c & 7] + ((c & 8) ? 60 : 0);
}

function secs(): number {
	const d = new Date();
	return d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds() +
		Math.floor(d.getMilliseconds() / 10) / 100;
}

const clip = (x: number): number => roundI(Math.max(-32000, Math.min(32000, x)));

class GwBasic {
	// Programme et analyse de la ligne courante
	prog!: [number, string][];
	currLine!: string; directLine!: string; editBuf!: string;
	currPos!: number; currLinePtr!: number; stmtPtr!: number; stmtPos!: number;
	forceLine!: number; errNum!: number; errLin!: number; onErrLine!: number;
	inHandler!: boolean; resPtr!: number; resPos!: number;
	jumped!: boolean; stopExec!: boolean; terminated!: boolean; tron!: boolean;
	keyFunction!: boolean; breakFlag!: boolean;
	contOk!: boolean; contJump!: boolean; contPtr!: number; contPos!: number;
	// Accumulateur
	vt!: VarType; vn!: number; vs!: string;
	// Variables, fonctions, boucles et données
	vars!: Store;
	arrays!: Map<string, Store>;
	fns!: Map<string, [number, number]>;
	defT!: { [letter: string]: VarType };
	optBase!: number; fnDepth!: number; evDepth!: number;
	forStk!: ForFrame[]; gosubStk!: GosubFrame[]; whileStk!: [number, number][];
	dataPtr!: number; dataPos!: number; dataLine!: number; dataIn!: boolean;
	rndX!: number;
	// Fichiers, clavier et environnement
	outF!: number; lpCol!: number;
	files!: Map<number, OpenFile>; fields!: Field[];
	keyBuf!: string[]; kbd!: Keyboard; lastPoll!: number;
	fileName!: string; keyList!: string[];
	autoLine!: number; autoStep!: number;
	isAuto!: boolean; isEdit!: boolean; showOk!: boolean;
	defSeg!: number; mem!: Uint8Array;
	pollCnt!: number;
	pOct!: number; pLen!: number; pTempo!: number; pStyle!: number;
	evLine!: number[]; evSt!: number[]; evPend!: boolean[];
	timerInt!: number; timerRef!: number;
	commonStr!: string;
	env!: Map<string, string>;
	usrDef!: number; varPtrs!: Map<string, Ref>; ptrKeys!: Map<string, number>;
	// Écran texte
	scrW!: number; vTop!: number; vBot!: number; row!: number; col!: number;
	ttyIn!: boolean; ttyOut!: boolean; eofCount!: number;
	// Écran graphique
	inGraph!: boolean; gMode!: number; gw!: number; gh!: number; glx!: number; gly!: number;
	gCol!: number; gRow!: number; gFore!: number; gBack!: number; drawScale!: number;
	pix!: Uint8Array; gText!: [string, number][][]; palette!: number[];
	gDirty!: boolean; gLast!: number;
	viewOn!: boolean; winOn!: boolean; winScr!: boolean;
	vx1!: number; vy1!: number; vx2!: number; vy2!: number; vox!: number; voy!: number;
	wx1!: number; wy1!: number; wx2!: number; wy2!: number;

	constructor() {
		// Programme : liste triée de [numéro, texte en jetons]
		this.prog = [];
		this.currLine = ''; this.directLine = ''; this.editBuf = '';
		this.currPos = 0; this.currLinePtr = 0; this.stmtPtr = 0; this.stmtPos = 0;
		this.forceLine = -1; this.errNum = 0; this.errLin = 0; this.onErrLine = 0;
		this.inHandler = false; this.resPtr = 0; this.resPos = 0;
		this.jumped = false; this.stopExec = false; this.terminated = false; this.tron = false;
		this.keyFunction = false; this.breakFlag = false;
		this.contOk = false; this.contJump = false; this.contPtr = 0; this.contPos = 0;
		// Accumulateur : type (%, !, #, $), valeur numérique et chaîne
		this.vt = '!'; this.vn = 0; this.vs = '';
		this.vars = new Store();
		this.arrays = new Map(); this.fns = new Map(); this.defT = {};
		this.optBase = 0; this.fnDepth = 0; this.evDepth = 0;
		this.forStk = []; this.gosubStk = []; this.whileStk = [];
		this.dataPtr = 1; this.dataPos = 0; this.dataLine = 0; this.dataIn = false;
		this.rndX = 0;
		this.outF = 0; this.lpCol = 0;
		this.files = new Map(); this.fields = [];
		this.keyBuf = []; this.kbd = new Keyboard(); this.lastPoll = 0;
		this.fileName = '';
		this.keyList = ['', 'LIST ', 'RUN\r', 'LOAD"', 'SAVE"', 'CONT\r', ',"LPT1', 'TRON\r',
			'TROFF\r', 'KEY ', 'SCREEN'];
		this.autoLine = 10; this.autoStep = 10;
		this.isAuto = false; this.isEdit = false; this.showOk = true;
		this.defSeg = 0; this.mem = new Uint8Array(65536);
		this.pollCnt = 0;
		this.pOct = 4; this.pLen = 4; this.pTempo = 120; this.pStyle = 7;
		this.evLine = []; this.evSt = []; this.evPend = [];
		this.timerInt = 1; this.timerRef = 0;
		this.commonStr = ',';
		this.env = new Map();
		this.usrDef = 0; this.varPtrs = new Map(); this.ptrKeys = new Map();
		// Écran texte
		this.scrW = 80; this.vTop = 1; this.vBot = 24; this.row = 1; this.col = 0;
		this.ttyIn = this.kbd.isTTY; this.ttyOut = tty.isatty(1); this.eofCount = 0;
		// Écran graphique
		this.inGraph = false; this.gMode = 0; this.gw = 640; this.gh = 200; this.glx = 0; this.gly = 0;
		this.gCol = 0; this.gRow = 0; this.gFore = 15; this.gBack = 0; this.drawScale = 4;
		this.pix = new Uint8Array(0); this.gText = []; this.palette = [];
		this.gDirty = false; this.gLast = 0;
		this.viewOn = false; this.winOn = false; this.winScr = false;
		this.vx1 = 0; this.vy1 = 0; this.vx2 = 0; this.vy2 = 0; this.vox = 0; this.voy = 0;
		this.wx1 = 0; this.wy1 = 0; this.wx2 = 1; this.wy2 = 1;
		this.clearAll();
	}

	// ----- Erreurs -----------------------------------------------------------------

	err(n: number): never { throw new GwError(n); }
	synErr(): never { this.err(2); }

	cint(x: number): number {
		if (!(x > -32768.5 && x < 32767.5)) this.err(6);
		return roundI(x) + 0;
	}

	// ----- Analyse du texte de la ligne courante -----------------------------------

	cur() {
		return this.currPos < this.currLine.length ? this.currLine[this.currPos] : '\0';
	}

	skipSp() {
		let c;
		while ((c = this.currLine[this.currPos]) === ' ' || c === '\t') this.currPos++;
	}

	nextCh() {
		this.skipSp();
		return this.cur();
	}

	tokAt(p: number): number {
		if (p >= this.currLine.length) return 0;
		const c = this.currLine.charCodeAt(p);
		if (c === 0xFF) return p + 1 < this.currLine.length ? this.currLine.charCodeAt(p + 1) : 0;
		return c >= 0x81 ? c - 0x80 : 0;
	}

	peekTok(): number {
		this.skipSp();
		return this.tokAt(this.currPos);
	}

	skipTok() { this.currPos += this.cur() === '\xFF' ? 2 : 1; }

	acceptTok(t: number): boolean {
		if (this.peekTok() !== t) return false;
		this.skipTok();
		return true;
	}

	expectTok(t: number) { if (!this.acceptTok(t)) this.synErr(); }

	accept(c: string): boolean {
		if (this.nextCh() !== c) return false;
		this.currPos++;
		return true;
	}

	expect(c: string) { if (!this.accept(c)) this.synErr(); }

	isDigit() { return isDigitC(this.nextCh()); }

	endOfStmt() {
		const c = this.nextCh();
		return c === '\0' || c === ':' || c === "'" || this.tokAt(this.currPos) === kELSE;
	}

	/** Vrai si un paramètre facultatif est présent. */
	hasArg() { return !this.endOfStmt() && this.nextCh() !== ','; }

	skipString() {
		do this.currPos++;
		while (this.currPos < this.currLine.length && this.currLine[this.currPos] !== '"');
		this.currPos++;
	}

	/** Avance jusqu'à la fin d'un DATA (':' hors guillemets). */
	skipData() {
		let q = false;
		while (this.currPos < this.currLine.length) {
			const c = this.currLine[this.currPos];
			if (c === '"') q = !q;
			else if (c === ':' && !q) return;
			this.currPos++;
		}
	}

	/** Avance jusqu'à la fin de l'instruction courante. */
	skipStmt() {
		while (this.currPos < this.currLine.length) {
			const c = this.currLine[this.currPos];
			if (c === '"') this.skipString();
			else if (c === ':' || c === "'" || this.tokAt(this.currPos) === kELSE) return;
			else this.currPos += c === '\xFF' ? 2 : 1;
		}
	}

	defaultType(k: string): VarType { return this.defT[k[0]] || '!'; }

	/** Lecture d'un nom de variable, avec son suffixe de type. */
	readName(): string {
		let k = '';
		let c;
		this.skipSp();
		while (isName(c = this.cur())) {
			if (k.length < 40) k += c;
			this.currPos++;
		}
		let t = this.cur();
		if (t === '%' || t === '!' || t === '#' || t === '$') this.currPos++;
		else t = this.defaultType(k);
		return k + t;
	}

	parseLineNum() {
		if (!this.isDigit()) this.synErr();
		let l = 0;
		let c;
		while (isDigitC(c = this.cur())) {
			if (l < 100000) l = l * 10 + Number(c);
			this.currPos++;
		}
		if (l > 65529) this.synErr();
		return l;
	}

	readWord() {
		let k = '';
		let c;
		this.skipSp();
		while (isAlpha(c = this.cur())) {
			k += c;
			this.currPos++;
		}
		return k;
	}

	// ----- Liste des lignes du programme -------------------------------------------

	/** Retourne [trouvée, position à partir de 1]. */
	findLine(n: number): [boolean, number] {
		let l = 0;
		let h = this.prog.length - 1;
		while (l <= h) {
			const m = (l + h) >> 1;
			if (this.prog[m][0] === n) return [true, m + 1];
			if (this.prog[m][0] < n) l = m + 1;
			else h = m - 1;
		}
		return [false, l + 1];
	}

	storeLine(n: number, text: string) {
		const [found, i] = this.findLine(n);
		if (found) this.prog.splice(i - 1, 1);
		if (text === '') return;
		if (this.prog.length >= MAX_LINE) this.err(7);
		this.prog.splice(i - 1, 0, [n, text]);
	}

	loadLine(p: number) {
		if (p === 0) this.currLine = this.directLine;
		else this.currLine = this.prog[p - 1] ? this.prog[p - 1][1] : '';
		this.currLinePtr = p;
	}

	// ----- Écran -------------------------------------------------------------------

	ansi(code: string) { if (this.ttyOut) emit('\x1B[' + code); }

	/** Écrit du texte sur l'écran en suivant la position du curseur. */
	write(s: string) {
		if (s === '') return;
		const t = toText(s);
		emit(t);
		for (const c of t) if (c >= ' ') this.col++;
		while (this.col > this.scrW) {
			this.col -= this.scrW;
			this.row = Math.min(this.row + 1, this.vBot);
		}
	}

	newLine() {
		emit('\n');
		this.col = 0;
		this.row = Math.min(this.row + 1, this.vBot);
	}

	grNewLine() {
		this.gCol = 0;
		if (this.gRow < 23) this.gRow++;
	}

	grOut(s: string) {
		for (const c of s) {
			if (c === '\r') this.grNewLine();
			else if (c >= ' ') {
				if (this.gCol >= this.scrW) this.grNewLine();
				(this.gText[this.gRow] || (this.gText[this.gRow] = []))[this.gCol] = [c, this.gFore];
				this.gCol++;
			}
		}
		this.gDirty = true;
	}

	/** En mode graphique sur un terminal, le texte fait partie de l'image. */
	graphText() { return this.inGraph && this.ttyOut; }

	writeFile(f: OpenFile, s: string) {
		const data = B(s);
		try {
			if (f.mode === 'R') f.pos += fs.writeSync(f.fd, data, 0, data.length, f.pos);
			else fs.writeSync(f.fd, data);
		} catch (e) {
			this.err(57);
		}
	}

	printer(s: string) {
		try {
			fs.appendFileSync('LPT1.TXT', B(s));
		} catch (e) {
			this.err(57);
		}
	}

	outS(s: string) {
		if (this.outF === 0) {
			if (this.graphText()) this.grOut(s);
			else this.write(s);
		} else if (this.outF === -1) {
			this.printer(s);
			this.lpCol += s.length;
		} else {
			const f = this.file(this.outF);
			this.writeFile(f, s);
			f.col += s.length;
			f.cnt += s.length;
		}
	}

	outLn() {
		const eol = process.platform === 'win32' ? '\r\n' : '\n';
		if (this.outF === 0) {
			if (this.graphText()) this.grNewLine();
			else this.newLine();
		} else if (this.outF === -1) {
			this.printer(eol);
			this.lpCol = 0;
		} else {
			const f = this.file(this.outF);
			this.writeFile(f, eol);
			f.col = 0;
		}
	}

	outCol() {
		if (this.outF === 0) return this.graphText() ? this.gCol : this.col;
		if (this.outF === -1) return this.lpCol;
		return this.file(this.outF).col;
	}

	outWidth() {
		if (this.outF === 0) return this.scrW;
		return this.outF === -1 ? 80 : 255;
	}

	errText(n: number): string { return U(ERRMSG[n] || 'Erreur non imprimable'); }

	screenMsg(s: string) {
		this.outF = 0;
		if (this.outCol() > 0) this.outLn();
		this.outS(s);
		this.outLn();
	}

	/** Division par zéro et dépassement : un message, puis l'exécution continue. */
	softErr(n: number) {
		if (this.onErrLine !== 0 && !this.inHandler) this.err(n);
		const f = this.outF;
		this.screenMsg(this.errText(n));
		this.outF = f;
	}

	showFunctionKey() {
		if (this.inGraph || !this.ttyOut) return;
		let out = '\x1B7\x1B[25;1H\x1B[2K';
		if (this.keyFunction) {
			const n = Math.trunc(this.scrW / 8);
			for (let i = 1; i <= n; i++) {
				const temp = this.keyList[i].replace(/\r/g, '').substr(0, 6);
				out += '\x1B[0m' + (i % 10) + '\x1B[7m' + toText(temp) + '\x1B[0m';
				if (i < n) out += rep(' ', 7 - temp.length);
			}
		}
		emit(out + '\x1B8');
	}

	clearScreen() {
		this.ansi('2J');
		this.ansi(this.vTop + ';1H');
		if (!this.ttyOut && this.col > 0) emit('\n');
		this.row = this.vTop;
		this.col = 0;
	}

	// ----- Image du mode graphique -------------------------------------------------

	viewRect(): [number, number, number, number] {
		if (this.viewOn) return [this.vx1, this.vy1, this.vx2, this.vy2];
		return [0, 0, this.gw - 1, this.gh - 1];
	}

	// Les coordonnées des fonctions suivantes sont relatives à la fenêtre VIEW
	putPixel(x: number, y: number, c: number) {
		const [x1, y1, x2, y2] = this.viewRect();
		x += x1;
		y += y1;
		if (x < x1 || y < y1 || x > x2 || y > y2) return;
		this.pix[y * this.gw + x] = c;
		this.gDirty = true;
	}

	getPixel(x: number, y: number): number {
		const [x1, y1] = this.viewRect();
		x += x1;
		y += y1;
		if (x < 0 || y < 0 || x >= this.gw || y >= this.gh) return 0;
		return this.pix[y * this.gw + x];
	}

	bar(x1: number, y1: number, x2: number, y2: number, c: number) {
		x1 = Math.max(x1, -this.gw); y1 = Math.max(y1, -this.gh);
		x2 = Math.min(x2, 2 * this.gw); y2 = Math.min(y2, 2 * this.gh);
		for (let y = y1; y <= y2; y++) {
			for (let x = x1; x <= x2; x++) this.putPixel(x, y, c);
		}
	}

	line(x1: number, y1: number, x2: number, y2: number, c: number) {
		const dx = Math.abs(x2 - x1);
		const dy = -Math.abs(y2 - y1);
		const sx = x1 < x2 ? 1 : -1;
		const sy = y1 < y2 ? 1 : -1;
		let e = dx + dy;
		for (let guard = 0; guard < 200000; guard++) {
			this.putPixel(x1, y1, c);
			if (x1 === x2 && y1 === y2) break;
			const e2 = 2 * e;
			if (e2 >= dy) { e += dy; x1 += sx; }
			if (e2 <= dx) { e += dx; y1 += sy; }
		}
	}

	rectangle(x1: number, y1: number, x2: number, y2: number, c: number) {
		this.line(x1, y1, x2, y1, c);
		this.line(x2, y1, x2, y2, c);
		this.line(x2, y2, x1, y2, c);
		this.line(x1, y2, x1, y1, c);
	}

	ellipse(x: number, y: number, a1: number, a2: number, rx: number, ry: number, c: number) {
		if (a2 < a1) a2 += 360;
		const steps = Math.max(8, Math.min(4000, Math.trunc((rx + ry) * (a2 - a1) / 45)));
		let px = null, py = null;
		for (let i = 0; i <= steps; i++) {
			const t = (a1 + (a2 - a1) * i / steps) * Math.PI / 180;
			const nx = roundI(x + rx * Math.cos(t));
			const ny = roundI(y - ry * Math.sin(t));
			if (px === null) this.putPixel(nx, ny, c);
			else this.line(px, py!, nx, ny, c);
			px = nx;
			py = ny;
		}
	}

	resetPalette() {
		this.palette = [0, 1, 2, 3, 4, 5, 20, 7, 56, 57, 58, 59, 60, 61, 62, 63];
	}

	/**
	 * Affiche l'écran graphique dans le terminal : 80 colonnes sur 25 lignes,
	 * deux points par caractère (demi-blocs, couleurs 24 bits).
	 */
	renderGraph() {
		if (!this.inGraph || !this.ttyOut || !this.gDirty) return;
		this.gDirty = false;
		this.gLast = Date.now();
		const bw = Math.trunc(this.gw / 80);
		const bh = this.gh / 50;
		const sub = new Array(80 * 50);
		for (let p = 0; p < this.pix.length; p++) {
			const c = this.pix[p];
			if (c === 0) continue;
			const k = Math.trunc(Math.trunc(p / this.gw) / bh) * 80 + Math.trunc((p % this.gw) / bw);
			const count = sub[k] || (sub[k] = new Map());
			count.set(c, (count.get(c) || 0) + 1);
		}
		const back = () => egaColor(this.palette[this.gBack & 15]);
		// La couleur la plus fréquente du bloc, pour conserver les traits fins
		const color = (x: number, y: number) => {
			const count = sub[y * 80 + x];
			if (!count) return back();
			let best = 0, max = 0;
			for (const [c, n] of count) if (n > max) { best = c; max = n; }
			return egaColor(this.palette[best]);
		};
		let out = '';
		const textW = Math.max(1, Math.trunc(80 / this.scrW));
		// Chaque rangée est positionnée : aucun saut de ligne, donc aucun défilement
		for (let row = 0; row < 25; row++) {
			out += '\x1B[' + (row + 1) + ';1H';
			for (let x = 0; x < 80; x++) {
				const t = this.gText[row] && this.gText[row][Math.trunc(x / textW)];
				if (t) {
					if (x % textW === 0) {
						out += '\x1B[48;2;' + back() + ';38;2;' + egaColor(this.palette[t[1] & 15]) + 'm' +
							toText(t[0]) + ' '.repeat(textW - 1);
					}
					continue;
				}
				out += '\x1B[38;2;' + color(x, 2 * row) + ';48;2;' + color(x, 2 * row + 1) + 'm▀';
			}
			out += '\x1B[0m';
		}
		// Le curseur est placé là où le texte suivant sera écrit
		emit(out + '\x1B[' + (this.gRow + 1) + ';' + (this.gCol * textW + 1) + 'H');
	}

	// ----- Clavier -----------------------------------------------------------------

	restoreTerminal() {
		this.kbd.setRaw(false);
		if (this.ttyOut) emit('\x1B[0m');
	}

	/** Lit les touches en attente : Ctrl+C et interceptions KEY(n). */
	pollKey() {
		if (!this.kbd.raw) return;
		const fkeys: { [scan: number]: number } = { 72: 11, 75: 12, 77: 13, 80: 14 };
		for (const key of this.kbd.read()) {
			let k = 0;
			if (key.length === 2) {
				const o = key.charCodeAt(1);
				if (o >= 59 && o <= 68) k = o - 58;
				else if (fkeys[o]) k = fkeys[o];
			}
			if (k > 0 && this.evSt[k]) this.evPend[k] = true;
			else if (key === '\x03') this.breakFlag = true;
			else if (this.keyBuf.length < 4096) this.keyBuf.push(key);
		}
		this.lastPoll = Date.now();
	}

	/** Un octet lu par une entrée bloquante, ajouté au tampon clavier. */
	readKey() {
		const c = this.kbd.byte();
		if (c === null) return false;
		this.keyBuf.push(c === '\n' ? '\r' : c);
		return true;
	}

	inkey() {
		if (this.kbd.interactive) {
			this.pollKey();
			if (this.inGraph && Date.now() - this.gLast > 100) this.renderGraph();
			if (this.keyBuf.length === 0) sleepMs(1);
		} else if (this.keyBuf.length === 0 && !this.readKey()) {
			// Évite une boucle sans fin quand l'entrée redirigée est épuisée
			if (++this.eofCount > 10000) throw new GwExit();
		}
		return this.keyBuf.length ? this.keyBuf.shift() : '';
	}

	/** Attend une touche (INPUT$). */
	getKey() {
		this.renderGraph();
		while (this.keyBuf.length === 0) {
			if (this.kbd.interactive) {
				this.pollKey();
				if (this.keyBuf.length === 0 && !this.breakFlag) sleepMs(10);
			} else if (!this.readKey()) throw new GwExit();
			if (this.breakFlag) return '\x03';
		}
		const key = this.keyBuf.shift()!;
		// Une touche étendue se lit en deux fois
		if (key.length > 1) this.keyBuf.unshift(key.slice(1));
		return key[0];
	}

	/** Attend une touche complète pour l'éditeur de ligne. */
	editKey() {
		while (this.keyBuf.length === 0) {
			const keys = this.kbd.read();
			if (keys.length) for (const k of keys) this.keyBuf.push(k);
			else sleepMs(10);
		}
		let key = this.keyBuf.shift()!;
		// Réunit les octets d'un caractère UTF-8
		if (key >= '\xC0' && key.length === 1) {
			while (this.keyBuf.length && this.keyBuf[0] >= '\x80' && this.keyBuf[0] < '\xC0') {
				key += this.keyBuf.shift();
			}
		}
		return key;
	}

	/**
	 * Éditeur de ligne (invite, INPUT, LINE INPUT, AUTO, EDIT). Retourne null
	 * après Ctrl+C.
	 */
	rawEditLine(initial: string): string | null {
		const W = Math.max(1, process.stdout.columns || 80);
		const chars = (s: string): string[] => s.match(/\0.|[\xC0-\xFF][\x80-\xBF]*|[^]/g) || [];
		let line = chars(initial);
		let pos = line.length;
		let insert = false;
		let old = 0;
		let curOff = 0;                    // Curseur, à partir du début de la ligne
		const start = this.col % W;
		const redraw = () => {
			let out = '';
			const up = Math.trunc((start + curOff) / W);
			if (up > 0) out += '\x1B[' + up + 'A';
			out += '\x1B[' + (start + 1) + 'G';
			out += toText(line.join('')) + ' '.repeat(Math.max(0, old - line.length));
			const end = start + Math.max(old, line.length);
			if (end > 0 && end % W === 0) out += ' \r';
			old = line.length;
			const target = start + pos;
			const back = Math.trunc(end / W) - Math.trunc(target / W);
			if (back > 0) out += '\x1B[' + back + 'A';
			out += '\x1B[' + (target % W + 1) + 'G';
			curOff = pos;
			emit(out);
		};
		if (line.length) redraw();
		let done = false;
		while (!done) {
			const key: string = this.editKey();
			let ext = '';
			if (key.length === 2 && key[0] === '\0') {
				const o = key.charCodeAt(1);
				if (ALT_KEY[o]) ext = KW[ALT_KEY[o]] + ' ';
				else if (o >= 59 && o <= 68) ext = this.keyList[o - 58];
				else if (o === 71) pos = 0;
				else if (o === 75) pos = Math.max(0, pos - 1);
				else if (o === 77) pos = Math.min(line.length, pos + 1);
				else if (o === 79) pos = line.length;
				else if (o === 82) insert = !insert;
				else if (o === 83) line.splice(pos, 1);
			} else if (key === '\x03') {
				pos = line.length;
				redraw();
				return null;
			} else if (key === '\x04') {
				if (line.length === 0) throw new GwExit();
			} else if (key === '\x08') {
				if (pos > 0) line.splice(--pos, 1);
			} else if (key === '\r') done = true;
			else if (key === '\x1B') {
				line = [];
				pos = 0;
			} else if (key >= ' ' || key === '\t') ext = key === '\t' ? ' ' : key;
			if (ext !== '') {
				if (ext.endsWith('\r')) {
					ext = ext.slice(0, -1);
					done = true;
				}
				const add = chars(ext);
				line.splice(pos, insert ? 0 : add.length, ...add);
				pos += add.length;
				if (line.length > 254) line.length = 254;
				pos = Math.min(pos, line.length);
			}
			if (done) pos = line.length;
			redraw();
		}
		emit('\n');
		return line.join('');
	}

	/** Lit une ligne au clavier. Retourne null après Ctrl+C. */
	editLine(initial = ''): string | null {
		this.renderGraph();
		let s;
		if (this.kbd.interactive) {
			this.kbd.setRaw(true);
			this.breakFlag = false;
			s = this.rawEditLine(initial);
			if (s === null) return null;
		} else {
			if (initial !== '') this.write(initial);
			s = this.kbd.line();
			if (s === null) throw new GwExit();
			if (!this.ttyIn) emit(toText(s) + '\n');
			s = initial + s;
		}
		if (!this.graphText()) {
			this.col = 0;
			this.row = Math.min(this.row + 1, this.vBot);
		} else {
			this.grOut(s);
			this.grNewLine();
		}
		return s.substr(0, 254);
	}

	// ----- Valeurs numériques ------------------------------------------------------

	fix(x: number, t: VarType) {
		if (Math.abs(x) > MAX_NUM) {
			this.softErr(6);
			x = x < 0 ? -MAX_NUM : MAX_NUM;
		}
		if (t === '%' && (x < -32768 || x > 32767)) t = '!';
		if (t === '!') x = sng(x);
		this.vn = x + 0;          // Pas de zéro négatif
		this.vt = t;
	}

	fixI(i: number) { this.fix(i, '%'); }
	needNum() { if (this.vt === '$') this.err(13); }

	setStr(s: string) {
		this.vs = s;
		this.vt = '$';
	}

	toInt() {
		this.needNum();
		return this.cint(this.vn);
	}

	toByte() {
		const i = this.toInt();
		if (i < 0 || i > 255) this.err(5);
		return i;
	}

	/**
	 * Lecture d'un nombre (constante, VAL, INPUT, READ) à partir de la position
	 * p. Retourne {ok, x, t, p}. En mode « lenient », les espaces sont ignorés
	 * et le signe est permis.
	 */
	scanNum(s: string, p: number, lenient: boolean): NumberScan {
		const ch = () => {
			if (lenient) while (s[p] === ' ' || s[p] === '\t') p++;
			return p < s.length ? upC(s[p]) : '\0';
		};
		let x = 0;
		let t: VarType = '!';
		let neg = false, any = false;
		const p0 = p;
		let c = ch();
		if (lenient && (c === '+' || c === '-')) {
			neg = c === '-';
			p++;
			c = ch();
		}
		if (c === '&') {
			p++;
			c = ch();
			let base = 8;
			if (c === 'H') { base = 16; p++; }
			else if (c === 'O') p++;
			let l = 0;
			for (;;) {
				const i = '0123456789ABCDEF'.indexOf(ch());
				if (i < 0 || i >= base) break;
				l = l * base + i;
				p++;
				any = true;
				if (l > 65535) this.err(6);
			}
			if (l > 32767) l -= 65536;
			x = l;
			t = '%';
		} else {
			let m = '';
			let dot = false, expS = false;
			let dig = 0, frac = 0, expV = 0;
			for (;;) {
				c = ch();
				if (isDigitC(c)) {
					any = true;
					if (m === '' && c === '0') { if (dot) frac++; }
					else if (m.length < 20) { m += c; if (dot) frac++; }
					else if (!dot) frac--;
					if (m !== '') dig++;
				} else if (c === '.' && !dot) dot = true;
				else break;
				p++;
			}
			if (any && (c === 'E' || c === 'D')) {
				const i = p;
				p++;
				let expNeg = false;
				c = ch();
				if (c === '+' || c === '-') { expNeg = c === '-'; p++; }
				if (isDigitC(ch())) {
					expS = true;
					if (upC(s[i]) === 'D') t = '#';
					let d;
					while (isDigitC(d = ch())) {
						if (expV < 1000) expV = expV * 10 + Number(d);
						p++;
					}
					if (expNeg) expV = -expV;
				} else p = i;
			}
			c = ch();
			if (!lenient && (c === '%' || c === '!' || c === '#')) {
				t = c as VarType;
				p++;
			} else if (!expS) {
				if (dig > 7) t = '#';
				else if (!dot) t = '%';
			}
			if (m !== '') {
				expV -= frac;
				if (m.length + expV > 39) {
					this.softErr(6);
					x = MAX_NUM;
				} else if (m.length + expV >= -38) x = Number(m + 'e' + expV);
				if (x > MAX_NUM) x = MAX_NUM;
			}
			if (t === '%' && x > 32767) {
				if (c === '%' && !lenient) this.err(6);
				t = '!';
			}
		}
		if (!any) p = p0;
		if (neg) x = -x;
		if (t === '%') x = this.cint(x);
		else if (t === '!') x = sng(x);
		return { ok: any, x: x + 0, t, p };
	}

	// ----- Variables et tableaux ---------------------------------------------------

	makeArr(name: string, dims: number[]): Store {
		const t = name.slice(-1) as VarType;
		let count = 1;
		for (const d of dims) {
			if (d < this.optBase) this.err(9);
			count *= d - this.optBase + 1;
			if (count * SIZES[t] > 65520) this.err(7);
		}
		const a = new Store();
		a.type = t;
		a.dim = dims;
		a.count = count;
		this.arrays.set(name, a);
		return a;
	}

	varRef(name: string): Ref {
		if (!this.vars.d.has(name)) this.vars.d.set(name, name.endsWith('$') ? '' : 0);
		return new Ref(this.vars, name, name.slice(-1) as VarType);
	}

	/** Analyse d'une référence de variable (scalaire ou élément de tableau). */
	getVarRef(): Ref {
		if (!isAlpha(this.nextCh())) this.synErr();
		const k = this.readName();
		const c = this.cur();
		if (c !== '(' && c !== '[') return this.varRef(k);
		this.currPos++;
		const sub = [];
		do {
			if (sub.length >= MAX_DIM) this.err(9);
			sub.push(this.evalI());
		} while (this.accept(','));
		if (!(this.accept(')') || this.accept(']'))) this.synErr();
		const a = this.arrays.get(k) || this.makeArr(k, new Array(sub.length).fill(10));
		if (a.dim.length !== sub.length) this.err(9);
		let idx = 0;
		sub.forEach((n, i) => {
			if (n < this.optBase || n > a.dim[i]) this.err(9);
			idx = idx * (a.dim[i] - this.optBase + 1) + n - this.optBase;
		});
		return new Ref(a, idx, k.slice(-1) as VarType);
	}

	loadRef(r: Ref) {
		this.vt = r.t;
		if (r.t === '$') this.vs = r.get() as string;
		else this.vn = r.get() as number;
	}

	storeNum(r: Ref, x: number) {
		if (r.t === '%') r.set(this.cint(x));
		else if (r.t === '!') r.set(sng(x));
		else r.set(x);
	}

	/** Range l'accumulateur dans la variable. */
	storeVal(r: Ref) {
		if ((r.t === '$') !== (this.vt === '$')) this.err(13);
		if (r.t === '$') r.set(this.vs);
		else this.storeNum(r, this.vn);
	}

	// Accès aux octets d'un tableau numérique (GET, PUT et PALETTE USING)
	getByte(a: Store, o: number): number {
		const [write, , size] = PACK[a.type];
		write((a.d.get(Math.trunc(o / size)) || 0) as number);
		return scratch[o % size];
	}

	setByte(a: Store, o: number, b: number) {
		const [write, read, size] = PACK[a.type];
		const i = Math.trunc(o / size);
		write((a.d.get(i) || 0) as number);
		scratch[o % size] = b & 255;
		a.d.set(i, read());
	}

	getInt(a: Store, o: number): number {
		const v = this.getByte(a, o) | (this.getByte(a, o + 1) << 8);
		return v > 32767 ? v - 65536 : v;
	}

	// ----- Fichiers ----------------------------------------------------------------

/** Fichier ouvert dont le numéro a déjà été vérifié. */
	file(n: number): OpenFile { return this.files.get(n)!; }

	fPeek(f: OpenFile): string {
		if (f.look === null) {
			if (f.inPos >= f.inLen) {
				try {
					f.inLen = fs.readSync(f.fd, f.inBuf!, 0, f.inBuf!.length, null);
				} catch (e) {
					this.err(57);
				}
				f.inPos = 0;
			}
			f.look = f.inPos < f.inLen ? String.fromCharCode(f.inBuf![f.inPos++]) : '\x1A';
		}
		return f.look;
	}

	fGet(n: number): string {
		const f = this.file(n);
		const c = this.fPeek(f);
		if (c !== '\x1A') {
			f.look = null;
			f.cnt++;
		}
		return c;
	}

	fEof(n: number): boolean { return this.fPeek(this.file(n)) === '\x1A'; }

	checkFile(n: number, m: string): number {
		const f = this.files.get(n);
		if (!f) this.err(52);
		if ((m === 'I' && f.mode !== 'I') || (m === 'O' && f.mode !== 'O' && f.mode !== 'A') ||
			(m === 'R' && f.mode !== 'R')) {
			this.err(54);
		}
		return n;
	}

	fileLength(n: number): number { return fs.fstatSync(this.file(n).fd).size; }

	closeFile(n: number) {
		const f = this.files.get(n);
		if (!f) return;
		try { fs.closeSync(f.fd); } catch (e) { /* déjà fermé */ }
		if (f.mode === 'R') this.dropFields(n, null);
		this.files.delete(n);
	}

	closeAll() {
		for (const n of [...this.files.keys()]) this.closeFile(n);
	}

	dropFields(n: number, id: string | null) {
		this.fields = this.fields.filter(f => !((n === 0 || f.f === n) && (id === null || f.ref.id() === id)));
	}

	// ----- Mémoire simulée et nombres aléatoires -----------------------------------

	peekB(a: number): number { return this.mem[a & 0xFFFF]; }
	pokeB(a: number, b: number) { this.mem[a & 0xFFFF] = b & 255; }

	/** Générateur aléatoire du GW-BASIC (congruentiel sur 24 bits). */
	doRnd(x: number): number {
		if (x < 0) {
			scratch.writeFloatLE(x, 0);
			const l = scratch.readUInt32LE(0);
			this.rndX = (l & 0xFFFF) | ((((l >>> 16) & 0x7F) | ((l >>> 24) & 0x80)) << 16);
		}
		if (x !== 0) this.rndX = (this.rndX * 214013 + 2531011) % 16777216;
		return this.rndX / 16777216;
	}

	// ----- Coordonnées graphiques --------------------------------------------------

	sx(x: number): number { return x - this.vox; }
	sy(y: number): number { return y - this.voy; }

	gColor(c: number): number {
		if (this.gMode === 1) return [0, 3, 5, 15][c & 3];
		if (this.gMode === 2) return c !== 0 ? 15 : 0;
		return c & 15;
	}

	logColor(p: number): number {
		let i = 0;
		while (i < 15 && this.gColor(i) !== p) i++;
		return i;
	}

	vWid() { return this.viewOn ? this.vx2 - this.vx1 + 1 : this.gw; }
	vHgt() { return this.viewOn ? this.vy2 - this.vy1 + 1 : this.gh; }

	mapX(x: number): number {
		if (this.winOn) x = (x - this.wx1) * (this.vWid() - 1) / (this.wx2 - this.wx1) + this.vox;
		return clip(x);
	}

	mapY(y: number): number {
		if (this.winOn) {
			const d = this.winScr ? y - this.wy1 : this.wy2 - y;
			y = d * (this.vHgt() - 1) / (this.wy2 - this.wy1) + this.voy;
		}
		return clip(y);
	}

	unX(l: number): number {
		if (!this.winOn) return l;
		return (l - this.vox) * (this.wx2 - this.wx1) / Math.max(1, this.vWid() - 1) + this.wx1;
	}

	unY(l: number): number {
		if (!this.winOn) return l;
		const v = (l - this.voy) * (this.wy2 - this.wy1) / Math.max(1, this.vHgt() - 1);
		return this.winScr ? v + this.wy1 : this.wy2 - v;
	}

	/** VARPTR : clé de 16 bits identifiant l'adresse d'une variable. */
	ptrKey(id: string): number {
		if (!this.ptrKeys.has(id)) this.ptrKeys.set(id, (0x1000 + 8 * this.ptrKeys.size) & 0xFFFF);
		return this.ptrKeys.get(id)!;
	}

	/**
	 * Variable désignée dans une chaîne DRAW ou PLAY par VARPTR$ ou par nom.
	 * Retourne [référence, position suivante].
	 */
	subRef(s: string, i: number): [Ref | null, number] {
		let r = null;
		if (i + 2 < s.length && '\x02\x03\x04\x08'.includes(s[i])) {
			r = this.varPtrs.get(s.substr(i, 3)) || null;
			i += 3;
		} else {
			let k = '';
			while (i < s.length && (isName(upC(s[i])) || '%!#$'.includes(s[i]))) k += upC(s[i++]);
			if (k !== '' && isAlpha(k[0])) {
				if (!'%!#$'.includes(k.slice(-1))) k += this.defaultType(k);
				if (this.vars.d.has(k)) r = this.varRef(k);
			}
		}
		if (s[i] === ';') i++;
		return [r, i];
	}

	subNum(s: string, i: number): [number, number] {
		const [r, j] = this.subRef(s, i);
		return [r && r.t !== '$' ? this.cint(r.get() as number) : 0, j];
	}

	envGet(n: string): string {
		n = upper(n);
		if (this.env.has(n)) return this.env.get(n)!;
		return U(process.env[toText(n)] || '').substr(0, 255);
	}

	// ----- Évaluation des expressions ----------------------------------------------

	evaluate() {
		if (++this.evDepth > 30) this.err(7);
		this.evalLog(0);
		this.evDepth--;
	}

	evalS(): string {
		this.evaluate();
		if (this.vt !== '$') this.err(13);
		return this.vs;
	}

	evalN() {
		this.evaluate();
		this.needNum();
		return this.vn;
	}

	evalI() {
		this.evaluate();
		return this.toInt();
	}

	evalB() {
		this.evaluate();
		return this.toByte();
	}

	/** AND, OR, XOR, EQV et IMP (NOT est traité comme opérande). */
	evalLog(lev: number): void {
		const next = () => lev === 4 ? this.evalRel() : this.evalLog(lev + 1);
		const op = [kIMP, kEQV, kXOR, kOR, kAND][lev];
		next();
		while (this.acceptTok(op)) {
			let a = this.toInt();
			next();
			const b = this.toInt();
			if (lev === 0) a = (~a) | b;
			else if (lev === 1) a = ~(a ^ b);
			else if (lev === 2) a ^= b;
			else if (lev === 3) a |= b;
			else a &= b;
			this.fixI(a);
		}
	}

	/** Opérateurs relationnels : = <> >< < > <= =< >= => */
	evalRel() {
		this.evalAdd();
		for (;;) {
			let op = 0;
			for (;;) {
				const c = this.nextCh();
				if (c === '<') op |= 1;
				else if (c === '=') op |= 2;
				else if (c === '>') op |= 4;
				else break;
				this.currPos++;
			}
			if (op === 0) return;
			let l, r;
			if (this.vt === '$') {
				l = this.vs;
				this.evalAdd();
				if (this.vt !== '$') this.err(13);
				r = this.vs;
			} else {
				l = this.vn;
				this.evalAdd();
				this.needNum();
				r = this.vn;
			}
			const cmp = l < r ? 1 : (l === r ? 2 : 4);
			this.fixI((op & cmp) ? -1 : 0);
		}
	}

	evalAdd() {
		this.evalMod();
		for (;;) {
			const c = this.nextCh();
			if (c !== '+' && c !== '-') return;
			this.currPos++;
			if (this.vt === '$') {
				if (c === '-') this.err(13);
				const l = this.vs;
				this.evalMod();
				if (this.vt !== '$') this.err(13);
				if (l.length + this.vs.length > 255) this.err(15);
				this.vs = l + this.vs;
			} else {
				const l = this.vn;
				const t = this.vt;
				this.evalMod();
				this.needNum();
				this.fix(c === '+' ? l + this.vn : l - this.vn, maxT(t, this.vt));
			}
		}
	}

	evalMod() {
		this.evalIntDiv();
		while (this.acceptTok(kMOD)) {
			const a = this.toInt();
			this.evalIntDiv();
			this.intResult(a, this.toInt(), true);
		}
	}

	evalIntDiv() {
		this.evalMul();
		while (this.nextCh() === '\\') {
			this.currPos++;
			const a = this.toInt();
			this.evalMul();
			this.intResult(a, this.toInt(), false);
		}
	}

	intResult(a: number, b: number, isMod: boolean) {
		if (b === 0) {
			this.softErr(11);
			this.fixI(a < 0 ? -32768 : 32767);
		} else this.fixI(isMod ? a % b : Math.trunc(a / b));
	}

	evalMul() {
		this.evalNeg();
		for (;;) {
			const c = this.nextCh();
			if (c !== '*' && c !== '/') return;
			this.currPos++;
			this.needNum();
			const l = this.vn;
			let t = this.vt;
			this.evalNeg();
			this.needNum();
			if (c === '*') this.fix(l * this.vn, maxT(t, this.vt));
			else {
				t = maxT(t, this.vt) === '#' ? '#' : '!';
				if (this.vn === 0) {
					this.softErr(11);
					this.fix(l < 0 ? -MAX_NUM : MAX_NUM, t);
				} else this.fix(l / this.vn, t);
			}
		}
	}

	evalNeg() {
		const c = this.nextCh();
		if (c === '-') {
			this.currPos++;
			this.evalNeg();
			this.needNum();
			this.fix(-this.vn, this.vt);
		} else if (c === '+') {
			this.currPos++;
			this.evalNeg();
		} else this.evalPow();
	}

	doPow(x: number, y: number): number {
		if (y === 0) return 1;
		if (x === 0) {
			if (y > 0) return 0;
			this.softErr(11);
			return MAX_NUM;
		}
		let neg = false;
		if (x < 0) {
			if (Math.floor(y) !== y) this.err(5);
			x = -x;
			neg = Math.abs(y) % 2 !== 0;
		}
		const t = y * Math.log(x);
		let r;
		if (t > 88.03) {
			this.softErr(6);
			r = MAX_NUM;
		} else if (t < -104) r = 0;
		else if (Math.floor(y) === y && Math.abs(y) <= 64) {
			let n = Math.abs(y);
			let b = x;
			r = 1;
			while (n > 0) {
				if (n & 1) r *= b;
				b *= b;
				n >>= 1;
			}
			if (y < 0) r = 1 / r;
		} else r = Math.exp(t);
		return neg ? -r : r;
	}

	evalPow() {
		this.evalPrimary();
		while (this.nextCh() === '^') {
			this.currPos++;
			this.needNum();
			const l = this.vn;
			const t = this.vt;
			const c = this.nextCh();
			if (c === '-' || c === '+') this.evalNeg();
			else this.evalPrimary();
			this.needNum();
			this.fix(this.doPow(l, this.vn), maxT(t, this.vt) === '#' ? '#' : '!');
		}
	}

	evalPrimary() {
		const c = this.nextCh();
		if (isDigitC(c) || c === '.' || c === '&') {
			const n = this.scanNum(this.currLine, this.currPos, false);
			this.currPos = n.p;
			if (!n.ok) this.synErr();
			this.vn = n.x;
			this.vt = n.t;
		} else if (c === '"') {
			this.setStr(this.quoted());
		} else if (c === '(') {
			this.currPos++;
			this.evaluate();
			this.expect(')');
		} else if (isAlpha(c)) {
			this.loadRef(this.getVarRef());
		} else if (c >= '\x81') {
			const t = this.tokAt(this.currPos);
			this.skipTok();
			this.evalFunc(t);
		} else if (c === '\0' || c === ':') this.err(22);
		else this.synErr();
	}

	/** Lit une constante chaîne à partir du guillemet courant. */
	quoted() {
		const p = ++this.currPos;
		while (this.currPos < this.currLine.length && this.currLine[this.currPos] !== '"') this.currPos++;
		const s = this.currLine.substring(p, this.currPos);
		if (this.currPos < this.currLine.length) this.currPos++;
		return s;
	}

	/** Appel d'une fonction définie par DEF FN. */
	callFn() {
		if (!isAlpha(this.nextCh())) this.synErr();
		const k = this.readName();
		const fn = this.fns.get(k)!;
		if (!fn) this.err(18);
		if (this.fnDepth >= 8) this.err(7);
		const args: [VarType, Value][] = [];
		if (this.accept('(')) {
			do {
				if (args.length >= MAX_PARM) this.synErr();
				this.evaluate();
				args.push([this.vt, this.vt === '$' ? this.vs : this.vn]);
			} while (this.accept(','));
			this.expect(')');
		}
		const save: [string, number, number] = [this.currLine, this.currLinePtr, this.currPos];
		const old: [Ref, Value][] = [];
		this.fnDepth++;
		try {
			this.loadLine(fn[0]);
			this.currPos = fn[1];
			let n = 0;
			if (this.accept('(')) {
				do {
					if (n >= args.length) this.synErr();
					const r = this.getVarRef();
					if ((r.t === '$') !== (args[n][0] === '$')) this.err(13);
					old.push([r, r.get()]);
					if (r.t === '$') r.set(args[n][1]);
					else this.storeNum(r, args[n][1] as number);
					n++;
				} while (this.accept(','));
				this.expect(')');
			}
			if (n !== args.length) this.synErr();
			this.expect('=');
			this.evaluate();
		} finally {
			for (let i = old.length - 1; i >= 0; i--) old[i][0].set(old[i][1]);
			[this.currLine, this.currLinePtr, this.currPos] = save;
			this.fnDepth--;
		}
		const t = k.slice(-1);
		if ((this.vt === '$') !== (t === '$')) this.err(13);
		if (this.vt !== '$') {
			if (t === '%') this.fixI(this.cint(this.vn));
			else this.fix(this.vn, t as VarType);
		}
	}

	dollar() {
		if (this.cur() !== '$') this.synErr();
		this.currPos++;
	}

	/** Fonctions prédéfinies. */
	evalFunc(t: number) {
		switch (t) {
		case kFN: this.callFn(); break;
		case kNOT:
			this.evalRel();
			this.fixI(~this.toInt());
			break;
		case kERL: this.fix(this.errLin, '!'); break;
		case kERR: this.fixI(this.errNum); break;
		case kCSRLIN: this.fixI(this.graphText() ? this.gRow + 1 : this.row); break;
		case kINKEY: this.setStr(this.inkey()!); break;
		case kTIMER: this.fix(secs(), '!'); break;
		case kPMAP: {
			this.expect('(');
			const x = this.evalN();
			this.expect(',');
			const n = this.evalI();
			this.expect(')');
			if (n === 0) this.fixI(this.mapX(x));
			else if (n === 1) this.fixI(this.mapY(x));
			else if (n === 2) this.fix(this.unX(clip(x)), '!');
			else if (n === 3) this.fix(this.unY(clip(x)), '!');
			else this.err(5);
			break;
		}
		case kDATE:
		case kTIME: {
			const d = new Date();
			const z = (n: number) => String(n).padStart(2, '0');
			this.setStr(t === kDATE ? z(d.getMonth() + 1) + '-' + z(d.getDate()) + '-' + d.getFullYear() :
				z(d.getHours()) + ':' + z(d.getMinutes()) + ':' + z(d.getSeconds()));
			break;
		}
		case kERDEV:
			if (this.cur() === '$') {
				this.currPos++;
				this.setStr('');
			} else this.fixI(0);
			break;
		case kENVIRON:
			this.dollar();
			this.expect('(');
			this.evaluate();
			this.expect(')');
			if (this.vt === '$') this.setStr(this.envGet(this.vs));
			else {
				const n = this.toInt();
				const key = Object.keys(process.env)[n - 1];
				this.setStr(key === undefined ? '' : U(key + '=' + process.env[key]).substr(0, 255));
			}
			break;
		case kINPUT: { // INPUT$(n[,#f])
			this.dollar();
			this.expect('(');
			const n = this.evalB();
			if (n === 0) this.err(5);
			let k = 0;
			if (this.accept(',')) {
				this.accept('#');
				k = this.checkFile(this.evalI(), 'I');
			}
			this.expect(')');
			let s = '';
			for (let i = 0; i < n; i++) {
				if (k > 0) {
					if (this.fEof(k)) this.err(62);
					s += this.fGet(k);
				} else s += this.getKey();
			}
			this.setStr(s);
			break;
		}
		case kSTRING: {
			this.expect('(');
			const n = this.evalB();
			this.expect(',');
			this.evaluate();
			let c;
			if (this.vt === '$') {
				if (this.vs === '') this.err(5);
				c = this.vs[0];
			} else c = String.fromCharCode(this.toByte());
			this.expect(')');
			this.setStr(rep(c, n));
			break;
		}
		case kINSTR: {
			this.expect('(');
			this.evaluate();
			let n = 1;
			if (this.vt !== '$') {
				n = this.toInt();
				if (n < 1 || n > 255) this.err(5);
				this.expect(',');
				this.evalS();
			}
			const s = this.vs;
			this.expect(',');
			const find = this.evalS();
			this.expect(')');
			let i = 0;
			if (n <= s.length) i = find === '' ? n : s.indexOf(find, n - 1) + 1;
			this.fixI(i);
			break;
		}
		case kLEFT: case kRIGHT: case kMID: {
			this.expect('(');
			const s = this.evalS();
			this.expect(',');
			const n = this.evalB();
			let i = 255;
			if (t === kMID) {
				if (n === 0) this.err(5);
				if (this.accept(',')) i = this.evalB();
			}
			this.expect(')');
			if (t === kLEFT) this.setStr(copy(s, 1, n));
			else if (t === kRIGHT) this.setStr(n >= s.length ? s : copy(s, s.length - n + 1, n));
			else this.setStr(copy(s, n, i));
			break;
		}
		case kRND: {
			let x = 1;
			if (this.accept('(')) {
				x = this.evalN();
				this.expect(')');
			}
			this.fix(this.doRnd(x), '!');
			break;
		}
		case kPOINT: {
			this.expect('(');
			const x = this.evalN();
			if (this.accept(',')) {
				const y = this.evalN();
				this.expect(')');
				if (!this.inGraph) this.err(5);
				const i = this.sx(this.mapX(x));
				const n = this.sy(this.mapY(y));
				if (i < 0 || n < 0 || i >= this.gw || n >= this.gh) this.fixI(-1);
				else this.fixI(this.logColor(this.getPixel(i, n)));
			} else {
				this.expect(')');
				const n = roundI(x);
				if (n === 0) this.fixI(this.glx);
				else if (n === 1) this.fixI(this.gly);
				else if (n === 2) this.fix(this.unX(this.glx), '!');
				else if (n === 3) this.fix(this.unY(this.gly), '!');
				else this.err(5);
			}
			break;
		}
		case kSCREEN: { // SCREEN(ligne,colonne[,z])
			this.expect('(');
			const n = this.evalI();
			this.expect(',');
			const k = this.evalI();
			let i = 0;
			if (this.accept(',')) i = this.evalI();
			this.expect(')');
			if (n < 1 || n > 25 || k < 1 || k > this.scrW) this.err(5);
			this.fixI(i !== 0 ? 7 : 32);
			break;
		}
		case kVARPTR: {
			const str = this.cur() === '$';
			if (str) this.currPos++;
			this.expect('(');
			if (!str && this.accept('#')) {
				const n = this.checkFile(this.evalI(), ' ');
				this.expect(')');
				this.fix(this.ptrKey('#' + n), '!');
				break;
			}
			const r = this.getVarRef();
			this.expect(')');
			const h = this.ptrKey(r.id());
			if (!str) this.fix(h, '!');
			else {
				const codes = { '%': '\x02', '$': '\x03', '!': '\x04', '#': '\x08' };
				const s = codes[r.t] + String.fromCharCode(h & 255, h >> 8);
				this.varPtrs.set(s, r);
				this.setStr(s);
			}
			break;
		}
		case kUSR:
			if (isDigitC(this.cur())) this.currPos++;
			this.expect('(');
			this.evaluate();
			this.expect(')');
			this.err(5); // Pas de langage machine
			break;
		case kIOCTL:
			if (this.cur() === '$') this.currPos++;
			this.expect('(');
			this.accept('#');
			this.checkFile(this.evalI(), ' ');
			this.expect(')');
			this.err(5);
			break;
		case kLTRIM: case kLTRIM + 1: case kTRIM: {
			this.expect('(');
			let s = this.evalS();
			this.expect(')');
			if (t !== kLTRIM + 1) s = lt(s);
			if (t !== kLTRIM) s = rt(s);
			this.setStr(s);
			break;
		}
		case kPLAY: case kPEN: case 160: case kSTRIG: case kEXTERR: {
			this.expect('(');
			const n = this.evalI();
			this.expect(')');
			if (n < 0 || (t === 160 && n > 3) || (t === kSTRIG && n > 7) || (t === kEXTERR && n > 3)) {
				this.err(5);
			}
			this.fixI(0);
			break;
		}
		default:
			if ((t >= 131 && t <= 134) || (t >= 136 && t <= 158) || (t >= 162 && t <= 164) ||
				(t >= 205 && t <= 210)) {
				this.numericFunc(t);
			} else this.synErr();
		}
	}

	/** Fonctions à un seul paramètre. */
	numericFunc(t: number) {
		this.expect('(');
		if (t >= 162 && t <= 164) this.accept('#');
		this.evaluate();
		this.expect(')');
		if (t === kLEN || t === kVAL || t === 148 || (t >= 205 && t <= 207)) {
			if (this.vt !== '$') this.err(13);
		} else if (t !== kFRE && this.vt === '$') this.err(13);
		const x = this.vt === '$' ? 0 : this.vn;
		switch (t) {
		case 131: this.fixI(Math.sign(x)); break;                  // SGN
		case 132: this.fix(Math.floor(x), this.vt); break;         // INT
		case 133: this.fix(Math.abs(x), this.vt); break;           // ABS
		case 134: if (x < 0) this.err(5); this.fix(Math.sqrt(x), '!'); break;
		case 136: this.fix(Math.sin(x), '!'); break;
		case 137: if (x <= 0) this.err(5); this.fix(Math.log(x), '!'); break;
		case 138:
			if (x > 88.02969) {
				this.softErr(6);
				this.fix(MAX_NUM, '!');
			} else this.fix(Math.exp(x), '!');
			break;
		case 139: this.fix(Math.cos(x), '!'); break;
		case 140: this.fix(Math.cos(x) === 0 ? MAX_NUM : Math.sin(x) / Math.cos(x), '!'); break;
		case 141: this.fix(Math.atan(x), '!'); break;
		case kFRE: this.fix(60000, '!'); break;
		case 143: this.fixI(255); break;                           // INP
		case 144: this.fixI((this.graphText() ? this.gCol : this.col) + 1); break;
		case kLEN: this.fixI(this.vs.length); break;
		case 146: this.setStr(numToStr(x, this.vt)); break;
		case kVAL: {
			const n = this.scanNum(this.vs, 0, true);
			if (n.ok) this.fix(n.x, n.t);
			else this.fix(0, '!');
			break;
		}
		case 148: if (this.vs === '') this.err(5); this.fixI(this.vs.charCodeAt(0)); break;
		case 149: this.setStr(String.fromCharCode(this.toByte())); break;   // CHR$
		case 150: this.fixI(this.peekB(word(x))); break;
		case 151: this.setStr(rep(' ', this.toByte())); break;
		case 152: case kHEX: {
			let l = roundI(x);
			if (l < -32768 || l > 65535) this.err(6);
			if (l < 0) l += 65536;
			this.setStr(numBase(l, t === kHEX ? 16 : 8));
			break;
		}
		case 154: this.fixI(this.lpCol + 1); break;
		case 155: this.fixI(this.cint(x)); break;
		case 156: this.fix(x, '!'); break;
		case 157: this.fix(x, '#'); break;
		case 158: this.fix(Math.trunc(x), this.vt); break;
		case 162: { // EOF
			const f = this.file(this.checkFile(this.toInt(), ' '));
			if (f.mode === 'I') this.fixI(this.fPeek(f) === '\x1A' ? -1 : 0);
			else if (f.mode === 'R') this.fixI(f.eof ? -1 : 0);
			else this.fixI(0);
			break;
		}
		case 163: case 164: { // LOC et LOF
			const n = this.checkFile(this.toInt(), ' ');
			const f = this.file(n);
			if (t === 164) this.fix(this.fileLength(n), '!');
			else if (f.mode === 'R') this.fix(f.rec, '!');
			else this.fix(Math.trunc(f.cnt / 128), '!');
			break;
		}
		case 205: {
			if (this.vs.length < 2) this.err(5);
			const v = this.vs.charCodeAt(0) + this.vs.charCodeAt(1) * 256;
			this.fixI(v > 32767 ? v - 65536 : v);
			break;
		}
		case 206: if (this.vs.length < 4) this.err(5); this.fix(mbfToNum(this.vs, 3), '!'); break;
		case 207: if (this.vs.length < 8) this.err(5); this.fix(mbfToNum(this.vs, 7), '#'); break;
		case kMKI: {
			const n = this.toInt();
			this.setStr(String.fromCharCode(n & 255, (n >> 8) & 255));
			break;
		}
		case 209: this.setStr(numToMbf(x, 3)); break;
		case 210: this.setStr(numToMbf(x, 7)); break;
		default: this.synErr();
		}
	}

	// ----- Sauts -------------------------------------------------------------------

	gotoIdx(i: number) {
		if (!this.prog[i - 1]) this.err(8);
		this.loadLine(i);
		this.currPos = 0;
		this.jumped = true;
		if (this.tron) this.outS('[' + this.prog[i - 1][0] + ']');
	}

	jumpTo(n: number) {
		const [found, i] = this.findLine(n);
		if (!found) this.err(8);
		this.gotoIdx(i);
	}

	doBreak(p: number) {
		if (this.currLinePtr > 0 && this.prog[this.currLinePtr - 1]) {
			this.screenMsg(MSG_BREAK + MSG_AT_LINE + this.prog[this.currLinePtr - 1][0]);
			this.contOk = true;
			this.contPtr = this.currLinePtr;
			this.contPos = p;
			this.contJump = true;
		} else this.screenMsg(MSG_BREAK);
		this.stopExec = true;
	}

	// ----- PRINT, PRINT USING et WRITE ---------------------------------------------

	doUsing() {
		const f = this.evalS();
		if (!(this.accept(';') || this.accept(','))) this.synErr();
		const l = f.length;
		const at = (j: number) => j < l ? f[j] : '\0';
		let q = 0;
		// Indique si un champ de format commence à la position j
		const fieldAt = (j: number): boolean => {
			const c = at(j);
			const n = at(j + 1);
			switch (c) {
			case '!': case '&': case '#': return true;
			case '\\':
				q = j + 1;
				while (at(q) === ' ') q++;
				return at(q) === '\\';
			case '.': return n === '#';
			case '+': return '#.$*'.includes(n);
			case '$': return n === '$';
			case '*': return n === '*';
			default: return false;
			}
		};
		let any = false;
		for (let p = 0; p < l; p++) if (fieldAt(p)) any = true;
		if (!any) this.err(5);
		let p = 0;
		// Affiche le texte littéral jusqu'au champ suivant
		const literal = (wrap: boolean) => {
			for (;;) {
				if (p >= l) {
					if (!wrap) return;
					p = 0;
				}
				if (fieldAt(p)) return;
				if (at(p) === '_' && p < l - 1) p++;
				this.outS(at(p));
				p++;
			}
		};
		let noNL = false;
		for (;;) {
			literal(true);
			this.evaluate();
			const c = at(p);
			if (c === '!' || c === '&' || c === '\\') {
				if (this.vt !== '$') this.err(13);
				if (c === '!') {
					this.outS((this.vs + ' ').substr(0, 1));
					p++;
				} else if (c === '&') {
					this.outS(this.vs);
					p++;
				} else {
					fieldAt(p);
					const b = q - p + 1;
					this.outS((this.vs + rep(' ', b)).substr(0, b));
					p = q + 1;
				}
			} else {
				if (this.vt === '$') this.err(13);
				let fl = 0, b = 0, a = -1;
				if (at(p) === '+') { fl = 1; p++; }
				if (f.substr(p, 3) === '**$') { fl |= 6; b = 2; p += 3; }
				else if (f.substr(p, 2) === '**') { fl |= 4; b = 2; p += 2; }
				else if (f.substr(p, 2) === '$$') { fl |= 2; b = 1; p += 2; }
				while (at(p) === '#' || at(p) === ',') {
					if (at(p) === ',') fl |= 8;
					b++;
					p++;
				}
				if (at(p) === '.') {
					a = 0;
					p++;
					while (at(p) === '#') { a++; p++; }
				}
				if (f.substr(p, 4) === '^^^^') { fl |= 16; p += 4; }
				if (!(fl & 1)) {
					if (at(p) === '+') { fl |= 32; p++; }
					else if (at(p) === '-') { fl |= 64; p++; }
				}
				this.outS(fmtNum(this.vn, b, a, fl));
			}
			if (this.accept(';') || this.accept(',')) {
				if (this.endOfStmt()) { noNL = true; break; }
			} else {
				if (!this.endOfStmt()) this.synErr();
				literal(false);
				break;
			}
		}
		if (!noNL) this.outLn();
	}

	/** Traite le « #n, » facultatif de PRINT et WRITE. */
	fileTarget() {
		this.outF = this.checkFile(this.evalI(), 'O');
		if (!this.accept(',') && !this.endOfStmt()) this.synErr();
	}

	doPrint(dev: number) {
		this.outF = dev;
		if (dev === 0 && this.accept('#')) this.fileTarget();
		if (this.acceptTok(kUSING)) {
			this.doUsing();
			return;
		}
		let noNL = false;
		const w = this.outWidth();
		while (!this.endOfStmt()) {
			const c = this.nextCh();
			noNL = true;
			const n = this.tokAt(this.currPos);
			if (c === ';') this.currPos++;
			else if (c === ',') {
				this.currPos++;
				const p = this.outCol();
				if (w < 255 && p >= w - w % 14 - 14) this.outLn();
				else this.outS(rep(' ', 14 - p % 14));
			} else if (n === kTAB || n === kSPC) {
				this.skipTok();
				let p = this.evalI();
				this.expect(')');
				if (p < 0) p = 0;
				if (n === kTAB && p > 0) p--;
				if (w < 255) p %= w;
				if (n === kSPC) this.outS(rep(' ', p));
				else {
					const col = this.outCol();
					if (p > col) this.outS(rep(' ', p - col));
					else if (p < col) {
						this.outLn();
						this.outS(rep(' ', p));
					}
				}
			} else {
				noNL = false;
				this.evaluate();
				let s;
				if (this.vt === '$') s = this.vs;
				else {
					s = numToStr(this.vn, this.vt);
					const p = this.outCol() + s.length;
					if (this.nextCh() !== ',' || (w < 255 && p >= w - w % 14 - 14) || (p + 1) % 14 !== 0) {
						s += ' ';
					}
				}
				const p = this.outCol();
				if (w < 255 && p > 0 && p + s.length > w) this.outLn();
				this.outS(s);
			}
		}
		if (!noNL) this.outLn();
	}

	doWrite() {
		this.outF = 0;
		if (this.accept('#')) this.fileTarget();
		while (!this.endOfStmt()) {
			this.evaluate();
			this.outS(this.vt === '$' ? '"' + this.vs + '"' : lt(numToStr(this.vn, this.vt)));
			if (this.accept(',') || this.accept(';')) this.outS(',');
			else break;
		}
		this.outLn();
	}

	// ----- INPUT, LINE INPUT, DATA, READ et RESTORE --------------------------------

	fileInput(isLine: boolean) {
		const n = this.checkFile(this.evalI(), 'I');
		this.expect(',');
		do {
			const r = this.getVarRef();
			if (this.fEof(n)) this.err(62);
			let s = '';
			let c = this.fGet(n);
			if (isLine) {
				while (c !== '\r' && c !== '\n' && c !== '\x1A') {
					s += c;
					c = this.fGet(n);
				}
			} else {
				while (c === ' ' || c === '\r' || c === '\n') c = this.fGet(n);
				if (c === '\x1A') this.err(62);
				if (c === '"' && r.t === '$') {
					c = this.fGet(n);
					while (c !== '"' && c !== '\x1A') {
						s += c;
						c = this.fGet(n);
					}
					c = this.fGet(n);
					while (c === ' ') c = this.fGet(n);
				} else {
					while (c !== ',' && c !== '\r' && c !== '\n' && c !== '\x1A' &&
						(r.t === '$' || c !== ' ')) {
						s += c;
						c = this.fGet(n);
					}
					if (r.t === '$') s = rt(s);
					else while (c === ' ') c = this.fGet(n);
				}
				// Le caractère lu en trop sera relu
				if (c !== ',' && c !== '\r' && c !== '\n' && c !== '\x1A') this.file(n).look = c;
			}
			if (c === '\r' && this.fPeek(this.file(n)) === '\n') this.fGet(n);
			s = s.substr(0, 255);
			if (r.t === '$') this.setStr(s);
			else {
				const v = this.scanNum(s, 0, true);
				this.fix(v.ok ? v.x : 0, v.ok ? v.t : '!');
			}
			this.storeVal(r);
		} while (!isLine && this.accept(','));
	}

	doInput(isLine: boolean) {
		if (this.accept('#')) {
			this.fileInput(isLine);
			return;
		}
		this.accept(';');
		let prompt = '';
		if (this.nextCh() === '"') {
			prompt = this.quoted();
			if (this.accept(';')) {
				if (!isLine) prompt += '? ';
			} else if (!this.accept(',')) this.synErr();
		} else if (!isLine) prompt = '? ';
		const varPos = this.currPos;
		for (;;) {
			this.outF = 0;
			this.outS(prompt);
			const ln = this.editLine();
			if (ln === null) {
				this.outLn();
				this.doBreak(this.stmtPos);
				return;
			}
			if (isLine) {
				const r = this.getVarRef();
				this.setStr(ln);
				this.storeVal(r);
				return;
			}
			// Une première passe vérifie la saisie, la seconde range les valeurs
			let ok = true;
			const len = ln.length;
			for (let pass = 0; pass < 2 && ok; pass++) {
				this.currPos = varPos;
				let p = 0;
				do {
					const r = this.getVarRef();
					while (p < len && ln[p] === ' ') p++;
					if (r.t === '$') {
						let v;
						if (ln[p] === '"') {
							const start = ++p;
							while (p < len && ln[p] !== '"') p++;
							v = ln.substring(start, p);
							p++;
							while (p < len && ln[p] === ' ') p++;
						} else {
							const start = p;
							while (p < len && ln[p] !== ',') p++;
							v = rt(ln.substring(start, p));
						}
						this.setStr(v);
					} else {
						this.vn = 0;
						this.vt = '!';
						if (p < len && ln[p] !== ',') {
							try {
								const v = this.scanNum(ln, p, true);
								ok = v.ok;
								p = v.p;
								this.vn = v.x;
								this.vt = v.t;
							} catch (e) {
								if (!(e instanceof GwError)) throw e;
								ok = false;
							}
						}
						while (p < len && ln[p] === ' ') p++;
						if (r.t === '%' && (this.vn < -32768 || this.vn > 32767)) ok = false;
					}
					if (!ok) break;
					if (pass === 1) this.storeVal(r);
					if (this.accept(',')) {
						if (ln[p] === ',') p++;
						else ok = false;
					} else {
						if (p < len) ok = false;
						break;
					}
				} while (ok);
			}
			if (ok) return;
			this.outS(U('?Recommencez depuis le début'));
			this.outLn();
		}
	}

	/** Retourne la prochaine donnée d'un DATA, ou null. */
	nextData(): string | null {
		while (this.dataPtr <= this.prog.length) {
			const [num, text] = this.prog[this.dataPtr - 1];
			const len = text.length;
			let p = this.dataPos;
			if (!this.dataIn) {
				while (p < len) {
					const c = text[p];
					if (c === '"') {
						do p++; while (p < len && text[p] !== '"');
						p++;
					} else if (c === "'" || c === tokStr(kREM)) p = len;
					else if (c === tokStr(kDATA)) {
						this.dataIn = true;
						p++;
						break;
					} else p += c === '\xFF' ? 2 : 1;
				}
				if (!this.dataIn) {
					this.dataPtr++;
					this.dataPos = 0;
					continue;
				}
			}
			while (p < len && text[p] === ' ') p++;
			let v;
			if (text[p] === '"') {
				const q = ++p;
				while (p < len && text[p] !== '"') p++;
				v = text.substring(q, p);
				while (p < len && text[p] !== ',' && text[p] !== ':') p++;
			} else {
				const q = p;
				while (p < len && text[p] !== ',' && text[p] !== ':') p++;
				v = rt(text.substring(q, p));
			}
			if (text[p] === ',') p++;
			else this.dataIn = false;
			this.dataPos = p;
			this.dataLine = num;
			return v;
		}
		return null;
	}

	doRead() {
		do {
			const r = this.getVarRef();
			const v = this.nextData();
			if (v === null) this.err(4);
			if (r.t === '$') this.setStr(v);
			else {
				this.vn = 0;
				this.vt = '!';
				if (v !== '') {
					const n = this.scanNum(v, 0, true);
					if (!n.ok || n.p < v.length) {
						this.forceLine = this.dataLine;
						this.synErr();
					}
					this.vn = n.x;
					this.vt = n.t;
				}
			}
			this.storeVal(r);
		} while (this.accept(','));
	}

	doRestore() {
		this.dataPtr = 1;
		this.dataPos = 0;
		this.dataIn = false;
		if (this.isDigit()) {
			const [found, i] = this.findLine(this.parseLineNum());
			if (!found) this.err(8);
			this.dataPtr = i;
		}
	}

	// ----- OPEN, CLOSE, FIELD, GET, PUT, LSET et RSET ------------------------------

	doOpen() {
		let name = this.evalS();
		let m = ' ';
		let rl = 128;
		let n;
		if (this.acceptTok(kFOR)) {
			if (this.acceptTok(kINPUT)) m = 'I';
			else {
				const modes: { [word: string]: string } = { OUTPUT: 'O', APPEND: 'A', RANDOM: 'R' };
				const w = this.readWord();
				if (!Object.prototype.hasOwnProperty.call(modes, w)) this.synErr();
				m = modes[w];
			}
			if (this.readWord() !== 'AS') this.synErr();
			this.accept('#');
			n = this.evalI();
			if (this.acceptTok(kLEN)) {
				this.expect('=');
				rl = this.evalI();
			}
		} else {
			if (name !== '') m = upC(name[0]);
			this.expect(',');
			this.accept('#');
			n = this.evalI();
			this.expect(',');
			name = this.evalS();
			if (this.accept(',')) rl = this.evalI();
		}
		if (n < 1 || n > MAX_FILE) this.err(52);
		if (this.files.has(n)) this.err(55);
		if (rl < 1 || rl > 32767) this.err(5);
		if (!'IOAR'.includes(m)) this.err(54);
		if (m === 'I' || m === 'R') name = findFile(name);
		if (name === '' || isDir(name)) this.err(ioError(name));
		let fd: number;
		try {
			if (m === 'R') fd = fs.openSync(B(name), exists(name) ? 'r+' : 'w+');
			else fd = fs.openSync(B(name), ({ I: 'r', O: 'w', A: 'a' } as { [mode: string]: string })[m]);
		} catch (e) {
			this.err(ioError(name));
		}
		this.files.set(n, {
			fd: fd!, mode: m, col: 0, cnt: 0, look: null, len: rl, buf: '\0'.repeat(rl), rec: 0, eof: false,
			pos: 0, inBuf: m === 'I' ? Buffer.alloc(4096) : null, inPos: 0, inLen: 0
		});
	}

	doClose() {
		if (this.endOfStmt()) {
			this.closeAll();
			return;
		}
		do {
			this.accept('#');
			const n = this.evalI();
			if (n < 1 || n > MAX_FILE) this.err(52);
			this.closeFile(n);
		} while (this.accept(','));
	}

	syncFields(n: number) {
		for (const f of this.fields) {
			if (f.f === n) f.ref.set(this.file(n).buf.substr(f.ofs, f.len));
		}
	}

	doField() {
		this.accept('#');
		const n = this.checkFile(this.evalI(), 'R');
		let o = 0;
		while (this.accept(',')) {
			const w = this.evalB();
			if (this.readWord() !== 'AS') this.synErr();
			const r = this.getVarRef();
			if (r.t !== '$') this.err(13);
			if (o + w > this.file(n).len) this.err(50);
			this.dropFields(0, r.id());
			this.fields.push({ f: n, ofs: o, len: w, ref: r });
			o += w;
		}
		this.syncFields(n);
	}

	doFileGetPut(isPut: boolean) {
		this.accept('#');
		const n = this.checkFile(this.evalI(), 'R');
		const f = this.file(n);
		let rec = f.rec + 1;
		if (this.accept(',')) rec = Math.floor(this.evalN());
		if (rec < 1 || rec > 16777215) this.err(63);
		const pos = (rec - 1) * f.len;
		if (isPut) {
			try {
				fs.writeSync(f.fd, B(f.buf), 0, f.len, pos);
			} catch (e) {
				this.err(57);
			}
		} else {
			const data = Buffer.alloc(f.len);
			const got = fs.readSync(f.fd, data, 0, f.len, pos);
			f.eof = got < f.len;
			f.buf = data.toString('latin1');
			this.syncFields(n);
		}
		f.pos = pos + f.len;
		f.rec = rec;
	}

	doLRSet(isR: boolean) {
		const r = this.getVarRef();
		if (r.t !== '$') this.err(13);
		this.expect('=');
		let v = this.evalS();
		const id = r.id();
		const field = this.fields.find(f => f.ref.id() === id);
		const l = field ? field.len : (r.get() as string).length;
		v = v.substr(0, l);
		const s = isR ? v.padStart(l, ' ') : v.padEnd(l, ' ');
		if (field) {
			const f = this.file(field.f);
			f.buf = f.buf.substr(0, field.ofs) + s + f.buf.substr(field.ofs + l);
		}
		r.set(s);
	}

	// ----- BSAVE, BLOAD, CALL, PALETTE et WAIT -------------------------------------

	doBSaveLoad(isLoad: boolean) {
		let name = this.evalS();
		let o = 0, l = 0;
		const hasO = this.accept(',');
		if (hasO) o = word(this.evalN());
		if (!isLoad) {
			this.expect(',');
			l = word(this.evalN());
		}
		if (isLoad) {
			name = findFile(name);
			const data = this.readAll(name);
			if (data.length < 7 || data[0] !== '\xFD') this.err(54);
			const h = B(data.substr(0, 7));
			if (!hasO) o = h.readUInt16LE(3);
			const n = Math.min(h.readUInt16LE(5), data.length - 7);
			for (let i = 0; i < n; i++) this.pokeB(o + i, data.charCodeAt(7 + i));
		} else {
			const data = Buffer.alloc(7 + l);
			data[0] = 0xFD;
			data.writeUInt16LE(this.defSeg, 1);
			data.writeUInt16LE(o, 3);
			data.writeUInt16LE(l, 5);
			for (let i = 0; i < l; i++) data[7 + i] = this.peekB(o + i);
			try {
				fs.writeFileSync(B(name), data);
			} catch (e) {
				this.err(ioError(name));
			}
		}
	}

	readAll(name: string): string {
		if (isFile(name)) {
			try {
				return fs.readFileSync(B(name)).toString('latin1');
			} catch (e) {
				// L'erreur BASIC est signalée ci-dessous
			}
		}
		return this.err(ioError(name));
	}

	doCall() {
		if (!isAlpha(this.nextCh())) this.synErr();
		const k = this.readName();
		if (this.vars.d.has(k) && k.endsWith('$')) this.err(13);
		if (this.accept('(')) {
			do this.getVarRef(); while (this.accept(','));
			this.expect(')');
		}
		this.err(5); // Pas de langage machine
	}

	/** Référence à un tableau (nom seul ou élément de départ) : [tableau, décalage]. */
	arrRef(): [Store, number] {
		this.skipSp();
		const p = this.currPos;
		if (!isAlpha(this.cur())) this.synErr();
		const k = this.readName();
		let o = 0;
		const c = this.cur();
		if (c === '(' || c === '[') {
			this.currPos = p;
			const r = this.getVarRef();
			o = (r.k as number) * SIZES[r.t];
		}
		if (!this.arrays.has(k)) this.err(5);
		return [this.arrays.get(k)!, o];
	}

	setPal(a: number, c: number) {
		if (this.inGraph) {
			this.palette[this.gColor(a) & 15] = c;
			this.gDirty = true;
		}
	}

	doPalette() {
		if (this.endOfStmt()) {
			this.resetPalette();
			this.gDirty = true;
			return;
		}
		if (this.acceptTok(kUSING)) {
			const [a, o] = this.arrRef();
			if (a.type !== '%') this.err(13);
			if (o + 32 > a.count * 2) this.err(5);
			for (let i = 0; i < 16; i++) {
				const c = this.getInt(a, o + i * 2);
				if (c >= 0 && c <= 63) this.setPal(i, c);
			}
			return;
		}
		const a = this.evalI();
		this.expect(',');
		const c = this.evalI();
		if (a < 0 || a > 15 || c < -1 || c > 63) this.err(5);
		if (c >= 0) this.setPal(a, c);
	}

	doWait() {
		this.evalN();
		this.expect(',');
		this.evalB();
		if (this.accept(',')) this.evalB();
	}

	// ----- Affectations et déclarations --------------------------------------------

	doLet() {
		const r = this.getVarRef();
		this.expect('=');
		this.evaluate();
		this.storeVal(r);
	}

	doMidStmt() {
		this.expect('(');
		const r = this.getVarRef();
		if (r.t !== '$') this.err(13);
		this.expect(',');
		const n = this.evalB();
		let m = 255;
		if (this.accept(',')) m = this.evalB();
		this.expect(')');
		this.expect('=');
		const s = this.evalS();
		const v = r.get() as string;
		if (n === 0 || n > v.length) this.err(5);
		m = Math.min(m, s.length, v.length - n + 1);
		r.set(v.substr(0, n - 1) + s.substr(0, m) + v.substr(n - 1 + m));
	}

	doDim() {
		do {
			if (!isAlpha(this.nextCh())) this.synErr();
			const k = this.readName();
			if (!(this.accept('(') || this.accept('['))) this.synErr();
			const d = [];
			do {
				if (d.length >= MAX_DIM) this.err(9);
				d.push(this.evalI());
			} while (this.accept(','));
			if (!(this.accept(')') || this.accept(']'))) this.synErr();
			if (this.arrays.has(k)) this.err(10);
			this.makeArr(k, d);
		} while (this.accept(','));
	}

	doErase() {
		do {
			if (!isAlpha(this.nextCh())) this.synErr();
			const k = this.readName();
			if (this.accept('(')) this.expect(')');
			if (!this.arrays.delete(k)) this.err(5);
		} while (this.accept(','));
	}

	doOption() {
		if (this.readWord() !== 'BASE') this.synErr();
		const n = this.parseLineNum();
		if (n > 1) this.synErr();
		if (this.arrays.size) this.err(10);
		this.optBase = n;
	}

	doDef() {
		if (this.acceptTok(kFN)) {
			if (this.currLinePtr === 0) this.err(12);
			if (!isAlpha(this.nextCh())) this.synErr();
			const k = this.readName();
			this.fns.set(k, [this.currLinePtr, this.currPos]);
			this.skipStmt();
		} else if (this.acceptTok(kUSR)) {
			let n = 0;
			if (isDigitC(this.cur())) {
				n = Number(this.cur());
				this.currPos++;
			}
			this.expect('=');
			this.evalN();
			this.usrDef |= 1 << n;
		} else {
			if (this.readWord() !== 'SEG') this.synErr();
			this.defSeg = 0;
			if (this.accept('=')) this.defSeg = word(this.evalN());
		}
	}

	doDefType(t: number) {
		const types: { [token: number]: VarType } = { 44: '$', 45: '%', 46: '!', 47: '#' };
		do {
			const d = this.nextCh();
			if (!isAlpha(d)) this.synErr();
			this.currPos++;
			let e = d;
			if (this.accept('-')) {
				e = this.nextCh();
				if (!isAlpha(e)) this.synErr();
				this.currPos++;
			}
			for (let c = d.charCodeAt(0); c <= e.charCodeAt(0); c++) {
				this.defT[String.fromCharCode(c)] = types[t];
			}
		} while (this.accept(','));
	}

	doSwap() {
		const a = this.getVarRef();
		this.expect(',');
		const b = this.getVarRef();
		if (a.t !== b.t) this.err(13);
		const v = a.get();
		a.set(b.get());
		b.set(v);
	}

	// ----- Boucles, sous-programmes et conditions ----------------------------------

	/** Recherche du NEXT (ou WEND) correspondant, en sautant les blocs imbriqués. */
	scanTo(open: number, close: number): boolean {
		let depth = 0;
		for (;;) {
			if (this.currPos >= this.currLine.length) {
				if (this.currLinePtr === 0 || this.currLinePtr >= this.prog.length) return false;
				this.loadLine(this.currLinePtr + 1);
				this.currPos = 0;
				continue;
			}
			const c = this.currLine[this.currPos];
			if (c === '"') { this.skipString(); continue; }
			if (c === "'") { this.currPos = this.currLine.length; continue; }
			const t = this.tokAt(this.currPos);
			if (t > 0) this.skipTok();
			else this.currPos++;
			if (t === kREM) this.currPos = this.currLine.length;
			else if (t === kDATA) this.skipData();
			else if (t === open) depth++;
			else if (t === close) {
				if (close === kNEXT) {
					do {
						if (isAlpha(this.nextCh())) {
							while (isName(this.cur())) this.currPos++;
							if ('%!#$'.includes(this.cur())) this.currPos++;
						}
						if (depth === 0) return true;
						depth--;
					} while (this.accept(','));
				} else {
					if (depth === 0) return true;
					depth--;
				}
			}
		}
	}

	doNext() {
		do {
			let i = this.forStk.length;
			if (i === 0) this.err(1);
			if (!this.endOfStmt()) {
				const id = this.getVarRef().id();
				while (i > 0 && this.forStk[i - 1].id !== id) i--;
				if (i === 0) this.err(1);
			}
			this.forStk.length = i;
			const f = this.forStk[i - 1];
			this.storeNum(f.ref, (f.ref.get() as number) + f.stp);
			const v = f.ref.get() as number;
			if ((f.stp >= 0 && v <= f.lim) || (f.stp < 0 && v >= f.lim)) {
				this.loadLine(f.lp);
				this.currPos = f.pos;
				return;
			}
			this.forStk.pop();
		} while (this.accept(','));
	}

	doFor() {
		const r = this.getVarRef();
		if (r.t === '$') this.err(13);
		this.expect('=');
		const x = this.evalN();
		this.expectTok(kTO);
		let lim = this.evalN();
		let stp = 1;
		if (this.acceptTok(kSTEP)) stp = this.evalN();
		if (!this.endOfStmt()) this.synErr();
		if (r.t === '%') {
			lim = this.cint(lim);
			stp = this.cint(stp);
		} else if (r.t === '!') {
			lim = sng(lim);
			stp = sng(stp);
		}
		this.storeNum(r, x);
		const id = r.id();
		for (let i = this.forStk.length - 1; i >= 0; i--) {
			if (this.forStk[i].id === id) {
				this.forStk.length = i;
				break;
			}
		}
		if (this.forStk.length >= MAX_FOR) this.err(7);
		this.forStk.push({ ref: r, id, lim, stp, lp: this.currLinePtr, pos: this.currPos });
		const v = r.get() as number;
		if ((stp >= 0 && v > lim) || (stp < 0 && v < lim)) {
			this.forStk.pop();
			if (!this.scanTo(kFOR, kNEXT)) this.err(26);
			if (this.accept(',')) this.doNext();
		}
	}

	doWhile() {
		const p = this.stmtPos;
		const v = this.evalN();
		const n = this.whileStk.length;
		const top = n > 0 && this.whileStk[n - 1][0] === this.currLinePtr && this.whileStk[n - 1][1] === p;
		if (v !== 0) {
			if (!top) {
				if (n >= MAX_WHILE) this.err(7);
				this.whileStk.push([this.currLinePtr, p]);
			}
		} else {
			if (top) this.whileStk.pop();
			if (!this.scanTo(kWHILE, kWEND)) this.err(29);
		}
	}

	doWend() {
		if (!this.whileStk.length) this.err(30);
		const w = this.whileStk[this.whileStk.length - 1];
		this.loadLine(w[0]);
		this.currPos = w[1];
		this.jumped = true;
	}

	gosubFrame(jmp: boolean, ev: number): GosubFrame {
		return {
			lp: this.currLinePtr, pos: this.currPos, for: this.forStk.length,
			while: this.whileStk.length, jmp, ev
		};
	}

	pushGosub(n: number) {
		if (this.gosubStk.length >= MAX_GOSUB) this.err(7);
		const frame = this.gosubFrame(false, 0);
		this.jumpTo(n);
		this.gosubStk.push(frame);
	}

	doReturn() {
		if (!this.gosubStk.length) this.err(3);
		const g = this.gosubStk.pop()!;
		this.forStk.length = Math.min(this.forStk.length, g.for);
		this.whileStk.length = Math.min(this.whileStk.length, g.while);
		if (g.ev > 0 && this.evSt[g.ev] === 2) this.evSt[g.ev] = 1;
		if (this.isDigit()) this.jumpTo(this.parseLineNum());
		else {
			this.loadLine(g.lp);
			this.currPos = g.pos;
			this.jumped = g.jmp;
		}
	}

	// Interception des événements : KEY(n), TIMER, COM(n), PEN, PLAY, STRIG(n)
	evParse(t: number, isOn: boolean): number {
		let x = 0;
		if (t !== kPEN && (isOn || (t !== kTIMER && t !== kPLAY))) {
			this.expect('(');
			x = this.evalN();
			this.expect(')');
		}
		const n = roundI(x);
		switch (t) {
		case kKEY: if (n < 1 || n > 20) this.err(5); return n;
		case kTIMER:
			if (isOn) {
				if (x <= 0 || x > 86400) this.err(5);
				this.timerInt = x;
			}
			return 21;
		case kCOM: if (n < 1 || n > 2) this.err(5); return 21 + n;
		case kPEN: return 24;
		case kPLAY: return 25;
		default:
			if (n < 0 || n > 6 || (n & 1)) this.err(5);
			return 26 + n / 2;
		}
	}

	doEvSet(i: number) {
		if (this.acceptTok(kON)) {
			this.evSt[i] = 1;
			if (i === 21) this.timerRef = secs();
		} else if (this.acceptTok(kOFF)) {
			this.evSt[i] = 0;
			this.evPend[i] = false;
		} else if (this.acceptTok(kSTOP)) this.evSt[i] = 2;
		else this.synErr();
	}

	/** Déclenche un événement en attente : GOSUB implicite. */
	fireEvent() {
		if (this.evSt[21] === 1) {
			let s = secs() - this.timerRef;
			if (s < 0) s += 86400;
			if (s >= this.timerInt) {
				this.evPend[21] = true;
				this.timerRef = secs();
			}
		}
		for (let i = 1; i <= 29; i++) {
			if (!this.evPend[i] || this.evSt[i] !== 1 || !this.evLine[i]) continue;
			this.evPend[i] = false;
			const [found, j] = this.findLine(this.evLine[i]);
			if (this.gosubStk.length < MAX_GOSUB && found) {
				this.gosubStk.push(this.gosubFrame(true, i));
				this.evSt[i] = 2;
				this.gotoIdx(j);
			}
			return;
		}
	}

	doOn() {
		const t = this.peekTok();
		if ([kKEY, kTIMER, kCOM, kPEN, kPLAY, kSTRIG].includes(t)) {
			this.skipTok();
			const n = this.evParse(t, true);
			this.expectTok(kGOSUB);
			const l = this.parseLineNum();
			if (l !== 0 && !this.findLine(l)[0]) this.err(8);
			this.evLine[n] = l;
			return;
		}
		if (this.acceptTok(kERROR)) {
			this.expectTok(kGOTO);
			const l = this.parseLineNum();
			if (l === 0) {
				this.onErrLine = 0;
				if (this.inHandler) {
					this.forceLine = this.errLin;
					this.err(this.errNum);
				}
			} else {
				if (!this.findLine(l)[0]) this.err(8);
				this.onErrLine = l;
			}
			return;
		}
		const n = this.evalI();
		if (n < 0 || n > 255) this.err(5);
		let isSub = false;
		if (this.acceptTok(kGOSUB)) isSub = true;
		else if (!this.acceptTok(kGOTO)) this.synErr();
		let k = 0, target = 0;
		do {
			k++;
			const l = this.parseLineNum();
			if (k === n) target = l;
		} while (this.accept(','));
		if (n === 0 || n > k) return;
		if (isSub) this.pushGosub(target);
		else this.jumpTo(target);
	}

	doIf() {
		this.evaluate();
		if (this.vt === '$') this.err(13);
		const cond = this.vn !== 0;
		this.accept(',');
		let isGoto = this.acceptTok(kGOTO);
		if (!isGoto && !this.acceptTok(kTHEN)) this.synErr();
		if (!cond) {
			// Recherche du ELSE correspondant en tenant compte des IF imbriqués
			isGoto = false;
			let depth = 0;
			for (;;) {
				if (this.currPos >= this.currLine.length) return;
				const c = this.currLine[this.currPos];
				if (c === '"') this.skipString();
				else if (c === "'") this.currPos = this.currLine.length;
				else {
					const t = this.tokAt(this.currPos);
					if (t > 0) this.skipTok();
					else this.currPos++;
					if (t === kREM) this.currPos = this.currLine.length;
					else if (t === kDATA) this.skipData();
					else if (t === kIF) depth++;
					else if (t === kELSE) {
						if (depth === 0) break;
						depth--;
					}
				}
			}
		}
		if (this.isDigit()) this.jumpTo(this.parseLineNum());
		else if (isGoto) this.synErr();
		else this.jumped = true;
	}

	// ----- Programme : effacement, chargement, sauvegarde --------------------------

	resetRun() {
		this.forStk = [];
		this.gosubStk = [];
		this.whileStk = [];
		this.dataPtr = 1;
		this.dataPos = 0;
		this.dataIn = false;
	}

	clearVars() {
		this.fields = [];
		this.vars = new Store();
		this.arrays = new Map();
		this.fns = new Map();
		this.varPtrs = new Map();
		this.ptrKeys = new Map();
	}

	clearAll() {
		this.clearVars();
		this.defT = {};
		this.optBase = 0;
		this.resetRun();
		this.rndX = 0x4FC752;
		this.onErrLine = 0;
		this.inHandler = false;
		this.contOk = false;
		this.closeAll();
		this.evSt = [];
		this.evPend = [];
		this.evLine = [];
		this.commonStr = ',';
	}

	/** Charge un programme enregistré en format binaire (en jetons). */
	loadBinary(data: string) {
		let pos = 1; // Saute la signature FF
		let pend = -1;
		let eof = false;
		const rb = () => {
			if (pend >= 0) {
				const b = pend;
				pend = -1;
				return b;
			}
			if (pos >= data.length) {
				eof = true;
				return 0;
			}
			return data.charCodeAt(pos++);
		};
		const rw = () => {
			const low = rb();
			return low + rb() * 256;
		};
		const num = (t: VarType, k: number) => {
			let buf = '';
			for (let i = 0; i < k; i++) buf += String.fromCharCode(rb());
			const x = mbfToNum(buf, k - 1);
			let s = lt(numToStr(x, t));
			if (t === '#' && !s.includes('D') && s.length <= 8) s += '#';
			else if (t === '!' && !s.includes('.') && !s.includes('E') && Math.abs(x) <= 32767) s += '!';
			return s;
		};
		const signes = '>=<+-*/^';
		do {
			if (rw() === 0) break;
			const n = rw();
			let s = '';
			let lit = false, inQ = false, dataM = false;
			for (;;) {
				const b = rb();
				const c = String.fromCharCode(b);
				if (b === 0 || eof) break;
				if (lit || (inQ && b !== 0x22)) s += c;
				else if (b === 0x22) { inQ = !inQ; s += '"'; }
				else if (dataM) { s += c; if (b === 0x3A) dataM = false; }
				else if (b === 0x0B) s += '&O' + numBase(rw(), 8);
				else if (b === 0x0C) s += '&H' + numBase(rw(), 16);
				else if (b === 0x0D || b === 0x0E) s += rw();
				else if (b === 0x0F) s += rb();
				else if (b >= 0x11 && b <= 0x1B) s += b - 0x11;
				else if (b === 0x1C) { const v = rw(); s += v > 32767 ? v - 65536 : v; }
				else if (b === 0x1D) s += num('!', 4);
				else if (b === 0x1F) s += num('#', 8);
				else if (b === 0x3A) {
					const b2 = rb();
					if (b2 === 0xA1) s += tokStr(kELSE);
					else if (b2 === 0x8F) {
						// « :REM' » est la forme en jetons de l'apostrophe ; un « :REM »
						// ordinaire doit conserver son deux-points
						const b3 = rb();
						s += b3 === 0xD9 ? "'" : ':' + tokStr(kREM);
						if (b3 !== 0xD9) pend = b3;
						lit = true;
					} else { s += ':'; pend = b2; }
				} else if (b === 0x8F) {
					const b2 = rb();
					if (b2 === 0xD9) s += "'";
					else { s += tokStr(kREM); pend = b2; }
					lit = true;
				} else if (b === 0x84) { s += tokStr(kDATA); dataM = true; }
				else if (b >= 0xE6 && b <= 0xED) s += signes[b - 0xE6];
				else if (b === 0xF4) s += '\\';
				else if (b === 0xD9) s += "'";
				else if (b >= 0xFD) {
					const b2 = rb() - 0x81 + ({ 0xFD: 205, 0xFE: 165, 0xFF: 128 } as { [prefix: number]: number })[b];
					if (b2 >= 128 && b2 <= 215) s += tokStr(b2);
				} else s += c;
			}
			this.storeLine(n, s.substr(0, 255));
		} while (!eof);
	}

	loadProgram(name: string, merge: boolean) {
		name = addExt(name);
		let data = this.readAll(findFile(name));
		if (!merge) this.prog = [];
		if (data[0] === '\xFF') {
			if (merge) this.err(54);
			this.loadBinary(data);
		} else {
			if (data[0] === '\xFE') this.err(54); // Fichier protégé
			const p = data.indexOf('\x1A');
			if (p >= 0) data = data.substr(0, p);
			if (data.substr(0, 3) === '\xEF\xBB\xBF') data = data.substr(3);
			for (let s of data.split(/\r\n|\r|\n/)) {
				s = lt(s.substr(0, 255));
				if (s === '') continue;
				if (!isDigitC(s[0])) this.err(66);
				const digits = (/^\d+/).exec(s)![0];
				const n = parseInt(digits.substr(0, 7), 10);
				if (n > 65529) this.synErr();
				this.storeLine(n, crunch(lt(s.substr(digits.length))));
			}
		}
		this.fileName = name;
	}

	doSave() {
		let name = this.fileName;
		if (this.hasArg()) name = this.evalS();
		if (this.accept(',')) this.readWord();
		if (name === '') this.err(64);
		name = addExt(name);
		const eol = process.platform === 'win32' ? '\r\n' : '\n';
		const out = this.prog.map(l => l[0] + ' ' + detok(l[1]) + eol).join('');
		if (isDir(name)) this.err(ioError(name));
		try {
			fs.writeFileSync(B(name), B(out));
		} catch (e) {
			this.err(ioError(name));
		}
		this.fileName = name;
	}

	parseRange(): [number, number] {
		let a = 0, b = 65535;
		if (this.isDigit()) {
			a = b = this.parseLineNum();
			if (this.accept('-')) {
				b = 65535;
				if (this.isDigit()) b = this.parseLineNum();
			}
		} else if (this.accept('-')) b = this.parseLineNum();
		return [a, b];
	}

	doList(dev: number) {
		const [a, b] = this.parseRange();
		this.outF = dev;
		for (const l of this.prog) {
			if (l[0] < a || l[0] > b) continue;
			this.outS(l[0] + ' ');
			this.outS(detok(l[1]));
			this.outLn();
			this.pollKey();
			if (this.breakFlag) {
				this.breakFlag = false;
				break;
			}
		}
		this.outF = 0;
		this.stopExec = true;
	}

	deleteRange(a: number, b: number): number {
		const n = this.prog.length;
		this.prog = this.prog.filter(l => l[0] < a || l[0] > b);
		return n - this.prog.length;
	}

	doDelete() {
		const [a, b] = this.parseRange();
		if (this.deleteRange(a, b) === 0) this.err(5);
		this.clearAll();
		this.stopExec = true;
	}

	doRenum() {
		let start = 10, old = 0, step = 10;
		if (this.isDigit()) start = this.parseLineNum();
		if (this.accept(',')) {
			if (this.isDigit()) old = this.parseLineNum();
			if (this.accept(',')) step = this.parseLineNum();
		}
		const count = this.prog.length;
		const i0 = this.findLine(old)[1];
		if (step === 0 || (i0 > 1 && i0 <= count && this.prog[i0 - 2][0] >= start) ||
			start + (count - i0) * step > 65529) {
			this.err(5);
		}
		const refs = [kGOTO, kGOSUB, kTHEN, kELSE, kRESTORE, kRESUME, kRUN];
		const texts = this.prog.map(l => {
			let s = l[1];
			let p = 0;
			while (p < s.length) {
				const c = s[p];
				if (c === '"') {
					do p++; while (p < s.length && s[p] !== '"');
					p++;
					continue;
				}
				if (c === "'" || c === tokStr(kREM) || c === tokStr(kDATA)) break;
				let t;
				if (c === '\xFF') {
					t = p + 1 < s.length ? s.charCodeAt(p + 1) : 0;
					p += 2;
				} else {
					t = c.charCodeAt(0) - 0x80;
					p++;
				}
				if (!refs.includes(t)) continue;
				for (;;) {
					p += spaces(s.substr(p));
					if (!isDigitC(s[p] || '')) break;
					const q = p;
					p += (/^\d*/).exec(s.substr(p))![0].length;
					const n = parseInt(s.substr(q, Math.min(7, p - q)), 10);
					const [found, j] = this.findLine(n);
					if (n <= 65529 && found) {
						if (j >= i0) {
							const u = String(start + (j - i0) * step);
							s = s.substr(0, q) + u + s.substr(p);
							p = q + u.length;
						}
					} else this.screenMsg('Ligne ' + n + U(' indéfinie') + MSG_AT_LINE + l[0]);
					p += spaces(s.substr(p));
					if (s[p] !== ',') break;
					p++;
				}
			}
			return s;
		});
		texts.forEach((s, i) => { this.prog[i][1] = s; });
		for (let i = i0; i <= count; i++) this.prog[i - 1][0] = start + (i - i0) * step;
		this.clearAll();
		this.stopExec = true;
	}

	// ----- Commandes du système de fichiers ----------------------------------------

	doFiles() {
		let pattern = '*.*';
		if (!this.endOfStmt()) pattern = this.evalS();
		const found = matchFiles(pattern);
		if (!found.length) this.err(53);
		this.outF = 0;
		this.outS(U(process.cwd()));
		this.outLn();
		for (const [name, full] of found) {
			let n = name;
			const i = n.indexOf('.');
			if (i > 0 && i <= 8 && n.length - i - 1 <= 3) n = n.substr(0, i).padEnd(8) + n.substr(i);
			else if (i < 0 && n.length <= 8) n = n.padEnd(8);
			n = n.padEnd(12);
			if (isDir(full)) n += '<DIR>';
			n = n.padEnd(18) + ' ';
			if (this.outCol() + n.length > this.scrW) this.outLn();
			this.outS(n);
		}
		if (this.outCol() > 0) this.outLn();
		let free = 0;
		if (fs.statfsSync) {
			const s = fs.statfsSync('.');
			free = s.bavail * s.bsize;
		}
		this.outS(free + ' octets libres');
		this.outLn();
	}

	doKill() {
		const found = matchFiles(this.evalS()).filter(f => !isDir(f[1]));
		if (!found.length) this.err(53);
		for (const f of found) {
			try {
				fs.unlinkSync(B(f[1]));
			} catch (e) {
				this.err(70);
			}
		}
	}

	doName() {
		let old = this.evalS();
		if (this.readWord() !== 'AS') this.synErr();
		const name = this.evalS();
		old = findFile(old);
		if (!exists(old)) this.err(53);
		if (exists(name)) this.err(58);
		try {
			fs.renameSync(B(old), B(name));
		} catch (e) {
			this.err((e as SystemError).code === 'EXDEV' ? 74 : ioError(name));
		}
	}

	doDir(t: number) {
		const d = this.evalS();
		try {
			if (t === kCHDIR) process.chdir(toText(d));
			else if (t === kMKDIR) fs.mkdirSync(B(d));
			else fs.rmdirSync(B(d));
		} catch (e) {
			this.err(t === kCHDIR ? 76 : 75);
		}
	}

	doShell() {
		let c = '';
		if (!this.endOfStmt()) c = this.evalS();
		this.kbd.setRaw(false);
		const windows = process.platform === 'win32';
		if (c === '') childProcess.spawnSync(windows ? process.env.COMSPEC! : '/bin/sh', [], { stdio: 'inherit' });
		else childProcess.spawnSync(toText(c), { shell: true, stdio: 'inherit' });
		this.kbd.setRaw(true);
	}

	/** L'horloge du système n'est pas modifiée : la valeur est seulement vérifiée. */
	doSetDateTime(t: number) {
		this.expect('=');
		const s = this.evalS();
		const m = (/^(\d*)[-/:]?(\d*)[-/:]?(\d*)/).exec(s)!;
		const n = [Number(m[1]), Number(m[2]), Number(m[3])];
		if (t === kDATE) {
			if (n[0] < 1 || n[0] > 12 || n[1] < 1 || n[1] > 31) this.err(5);
		} else if (n[0] > 23 || n[1] > 59 || n[2] > 59) this.err(5);
	}

	doRandomize() {
		let x;
		if (this.endOfStmt()) {
			let ok;
			do {
				this.outF = 0;
				this.outS(U('Germe du générateur aléatoire (-32768 à 32767)? '));
				const s = this.editLine();
				if (s === null) {
					this.outLn();
					this.doBreak(this.stmtPos);
					return;
				}
				const n = this.scanNum(s, 0, true);
				x = n.x;
				ok = n.ok && s.substr(n.p).trim() === '';
			} while (!ok || x < -32768 || x > 32767);
		} else x = this.evalN();
		this.rndX = (this.rndX & 0xFF) | (word(x) << 8);
		this.doRnd(1);
	}

	// ----- Écran et clavier --------------------------------------------------------

	doCls() {
		if (!this.endOfStmt()) this.evalI();
		if (this.inGraph) {
			if (this.viewOn) {
				const [x1, y1, x2, y2] = this.viewRect();
				this.bar(0, 0, x2 - x1, y2 - y1, 0);
			} else this.pix.fill(0);
			this.gText = [];
			this.gCol = this.gRow = 0;
			this.gDirty = true;
			if (this.ttyOut) emit('\x1B[2J');
			return;
		}
		this.clearScreen();
		if (this.keyFunction) this.showFunctionKey();
	}

	doColor() {
		let f = -1, b = -1;
		if (this.hasArg()) f = this.evalI();
		if (this.accept(',')) {
			if (this.hasArg()) b = this.evalI();
			if (this.accept(',')) this.evalI();
		}
		if (f > 31 || b > 15) this.err(5);
		if (this.inGraph) {
			if (this.gMode === 1) {
				if (f >= 0) this.gBack = f & 15;
			} else {
				if (f >= 0) this.gFore = this.gColor(f);
				if (b >= 0) this.gBack = b;
			}
			this.gDirty = true;
			return;
		}
		if (f >= 0) this.ansi((f > 15 ? '5' : '25') + ';' + ansiColor(f & 15, 30) + 'm');
		if (b >= 0) this.ansi(ansiColor(b & 7, 40) + 'm');
	}

	doLocate() {
		const graph = this.graphText();
		let r = graph ? this.gRow + 1 : this.row;
		let c = (graph ? this.gCol : this.col) + 1;
		if (this.hasArg()) r = this.evalI();
		if (this.accept(',')) {
			if (this.hasArg()) c = this.evalI();
			while (this.accept(',')) if (this.hasArg()) this.evalI();
		}
		if (graph) {
			if (r < 1 || r > 24 || c < 1 || c > this.scrW) this.err(5);
			this.gRow = r - 1;
			this.gCol = c - 1;
			return;
		}
		if (r < this.vTop || r > this.vBot || c < 1 || c > this.scrW) this.err(5);
		if (this.ttyOut) emit('\x1B[' + r + ';' + c + 'H');
		else {
			// Sortie redirigée : on approche la position avec des espaces
			if (r !== this.row || c - 1 < this.col) {
				emit('\n');
				this.col = 0;
			}
			emit(' '.repeat(c - 1 - this.col));
		}
		this.row = r;
		this.col = c - 1;
	}

	doKey() {
		if (this.nextCh() === '(') this.doEvSet(this.evParse(kKEY, false));
		else if (this.acceptTok(kON)) {
			this.keyFunction = true;
			this.showFunctionKey();
		} else if (this.acceptTok(kOFF)) {
			this.keyFunction = false;
			this.showFunctionKey();
		} else if (this.acceptTok(kLIST)) {
			for (let n = 1; n <= 10; n++) {
				this.outS('F' + n + ' ' + this.keyList[n].replace(/\r/g, ''));
				this.outLn();
			}
		} else {
			const n = this.evalI();
			this.expect(',');
			const s = this.evalS();
			if (n < 1 || n > 10) this.err(5);
			this.keyList[n] = s.substr(0, 15);
			if (this.keyFunction) this.showFunctionKey();
		}
	}

	doWidth() {
		if (this.nextCh() === '"' || this.nextCh() === '#') {
			this.skipStmt();
			return;
		}
		const n = this.evalI();
		if (this.accept(',')) this.evalI();
		if (n !== 40 && n !== 80) this.err(5);
		this.scrW = n;
		this.vTop = 1;
		this.vBot = 24;
		this.clearScreen();
	}

	// ----- Son (sans carte son : seules les durées sont respectées) ----------------

	delay(ms: number) {
		if (!this.ttyOut || !(ms > 0)) return;
		const end = Date.now() + Math.min(ms, 3600000);
		while (!this.breakFlag && Date.now() < end) {
			sleepMs(Math.min(50, end - Date.now()));
			this.pollKey();
		}
	}

	doSound() {
		const f = this.evalN();
		this.expect(',');
		const d = this.evalN();
		if ((f < 37 && f !== 0) || f > 32767 || d < 0 || d > 65535) this.err(5);
		this.delay(d * 1000 / 18.2);
	}

	playStr(s: string, depth: number) {
		if (depth > 8) this.err(7);
		const ofs: { [note: string]: number } = { A: 9, B: 11, C: 0, D: 2, E: 4, F: 5, G: 7 };
		let i = 0;
		const len = s.length;
		const num = (def: number): number => {
			while (s[i] === ' ') i++;
			if (s[i] === '=') {
				const [v, j] = this.subNum(s, i + 1);
				i = j;
				return v;
			}
			if (!(i < len && isDigitC(s[i]))) return def;
			let v = 0;
			while (i < len && isDigitC(s[i])) {
				if (v < 1000) v = v * 10 + Number(s[i]);
				i++;
			}
			return v;
		};
		while (i < len && !this.breakFlag) {
			const c = upC(s[i++]);
			let n = -2;
			let l = 0;
			if (ofs[c] !== undefined) {
				n = this.pOct * 12 + ofs[c];
				if (i < len && '#+-'.includes(s[i])) n += s[i++] === '-' ? -1 : 1;
				l = num(this.pLen);
			} else {
				switch (c) {
				case 'N': n = num(0) - 1; l = this.pLen; break;
				case 'P': case 'R': n = -1; l = num(this.pLen); break;
				case 'O': this.pOct = num(4) % 7; break;
				case '>': if (this.pOct < 6) this.pOct++; break;
				case '<': if (this.pOct > 0) this.pOct--; break;
				case 'L': this.pLen = num(4); break;
				case 'T': this.pTempo = num(120); break;
				case 'X': {
					const [r, j] = this.subRef(s, i);
					i = j;
					if (r && r.t === '$') this.playStr(r.get() as string, depth + 1);
					break;
				}
				case 'M':
					if (i < len) {
						const styles: { [letter: string]: number } = { N: 7, L: 8, S: 6 };
						const m = upC(s[i++]);
						if (styles[m]) this.pStyle = styles[m];
					}
					break;
				}
			}
			if (this.pLen < 1 || this.pLen > 64 || this.pTempo < 32 || this.pTempo > 255) {
				this.pLen = 4;
				this.pTempo = 120;
				this.err(5);
			}
			if (n > -2) {
				if (l < 1 || l > 64) l = this.pLen;
				let d = 240000.0 / (this.pTempo * l);
				while (s[i] === '.') {
					d *= 1.5;
					i++;
				}
				this.delay(d);
			}
		}
	}

	// ----- Graphiques --------------------------------------------------------------

	needGraph() { if (!this.inGraph) this.err(5); }

	pair(): [number, number] {
		this.expect('(');
		const a = this.evalN();
		this.expect(',');
		const b = this.evalN();
		this.expect(')');
		return [a, b];
	}

	parseXY(): [number, number] {
		const rel = this.acceptTok(kSTEP);
		let [a, b] = this.pair();
		if (rel) {
			a += this.unX(this.glx);
			b += this.unY(this.gly);
		}
		return [this.mapX(a), this.mapY(b)];
	}

	optColor() {
		if (this.hasArg()) return this.gColor(this.evalI());
		return this.gFore;
	}

	doScreen() {
		let m = 0;
		if (this.nextCh() !== ',') m = this.evalI();
		while (this.accept(',')) if (this.hasArg()) this.evalI();
		if (m === 0) {
			if (this.inGraph) {
				this.renderGraph();
				this.inGraph = false;
				this.scrW = 80;
				this.vTop = 1;
				this.vBot = 24;
				this.clearScreen();
				if (this.keyFunction) this.showFunctionKey();
			}
			return;
		}
		if (![1, 2, 7, 8, 9].includes(m)) this.err(5);
		if (!this.inGraph && this.ttyOut) emit('\x1B[2J');
		this.inGraph = true;
		this.viewOn = this.winOn = false;
		this.vox = this.voy = 0;
		this.gMode = m;
		this.gw = (m === 1 || m === 7) ? 320 : 640;
		this.gh = m === 9 ? 350 : 200;
		this.gFore = m === 1 ? this.gColor(3) : 15;
		this.gBack = 0;
		this.scrW = this.gw / 8;
		this.glx = this.gw / 2;
		this.gly = this.gh / 2;
		this.gCol = this.gRow = 0;
		this.pix = new Uint8Array(this.gw * this.gh);
		this.gText = [];
		this.resetPalette();
		this.gDirty = true;
	}

	doPset(isSet: boolean) {
		this.needGraph();
		const [x, y] = this.parseXY();
		let c = isSet ? this.gFore : 0;
		if (this.accept(',')) c = this.gColor(this.evalI());
		this.putPixel(this.sx(x), this.sy(y), c);
		this.glx = x;
		this.gly = y;
	}

	doLine() {
		this.needGraph();
		let x1 = this.glx, y1 = this.gly;
		if (this.nextCh() !== '-') [x1, y1] = this.parseXY();
		this.expect('-');
		this.glx = x1;
		this.gly = y1;
		const [x2, y2] = this.parseXY();
		let c = this.gFore;
		let b = '';
		if (this.accept(',')) {
			c = this.optColor();
			if (this.accept(',')) b = this.readWord();
		}
		const ax = this.sx(x1), ay = this.sy(y1);
		const bx = this.sx(x2), by = this.sy(y2);
		if (b === 'B') this.rectangle(ax, ay, bx, by, c);
		else if (b === 'BF') this.bar(Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by), c);
		else this.line(ax, ay, bx, by, c);
		this.glx = x2;
		this.gly = y2;
	}

	doCircle() {
		this.needGraph();
		const [x, y] = this.parseXY();
		this.expect(',');
		let r = this.evalN();
		let c = this.gFore;
		let a1 = 0, a2 = 2 * Math.PI;
		let asp = 4 / 3 * this.gh / this.gw;
		if (this.accept(',')) {
			c = this.optColor();
			if (this.accept(',')) {
				if (this.nextCh() !== ',') a1 = Math.abs(this.evalN());
				if (this.accept(',')) {
					if (this.nextCh() !== ',') a2 = Math.abs(this.evalN());
					if (this.accept(',')) asp = this.evalN();
				}
			}
		}
		if (this.winOn) r = r * (this.vWid() - 1) / Math.abs(this.wx2 - this.wx1);
		if (asp <= 0) asp = 1;
		let rx = r;
		let ry = r * asp;
		if (asp > 1) {
			rx = r / asp;
			ry = r;
		}
		rx = Math.min(Math.abs(rx), 4000);
		ry = Math.min(Math.abs(ry), 4000);
		this.ellipse(this.sx(x), this.sy(y), Math.trunc((a1 % 7) * 180 / Math.PI + 0.5),
			Math.trunc((a2 % 7) * 180 / Math.PI + 0.5), Math.trunc(rx), Math.trunc(ry), c);
		this.glx = x;
		this.gly = y;
	}

	doPaint() {
		this.needGraph();
		let [x, y] = this.parseXY();
		let c = this.gFore;
		let b = -1;
		if (this.accept(',')) {
			c = this.optColor();
			if (this.accept(',')) b = this.gColor(this.evalI());
		}
		if (b < 0) b = c;
		const [vx1, vy1, vx2, vy2] = this.viewRect();
		const maxX = vx2 - vx1;
		const maxY = vy2 - vy1;
		x = this.sx(x);
		y = this.sy(y);
		if (x < 0 || y < 0 || x > maxX || y > maxY) return;
		const free = (px: number, py: number) => {
			const p = this.getPixel(px, py);
			return p !== b && p !== c;
		};
		const stack = [[x, y]];
		while (stack.length) {
			[x, y] = stack.pop()!;
			if (!free(x, y)) continue;
			let xl = x, xr = x;
			while (xl > 0 && free(xl - 1, y)) xl--;
			while (xr < maxX && free(xr + 1, y)) xr++;
			this.line(xl, y, xr, y, c);
			for (const dy of [-1, 1]) {
				if (y + dy < 0 || y + dy > maxY) continue;
				let run = false;
				for (let i = xl; i <= xr; i++) {
					const f = free(i, y + dy);
					if (f && !run) stack.push([i, y + dy]);
					run = f;
				}
			}
		}
	}

	drawStr(s: string, depth: number) {
		if (depth > 8) this.err(7);
		const dirs: { [letter: string]: [number, number] } = {
			U: [0, -1], D: [0, 1], L: [-1, 0], R: [1, 0], E: [1, -1], F: [1, 1], G: [-1, 1], H: [-1, -1]
		};
		let i = 0;
		const len = s.length;
		let noDraw = false, noMove = false;
		const num = (def: number): number => {
			while (s[i] === ' ') i++;
			let neg = false;
			if (s[i] === '+' || s[i] === '-') neg = s[i++] === '-';
			let v = def;
			if (s[i] === '=') {
				[v, i] = this.subNum(s, i + 1);
			} else if (i < len && isDigitC(s[i])) {
				v = 0;
				while (i < len && isDigitC(s[i])) {
					if (v < 10000) v = v * 10 + Number(s[i]);
					i++;
				}
			}
			return neg ? -v : v;
		};
		const scaled = (v: number) => Math.trunc(v * this.drawScale / 4);
		while (i < len) {
			const c = upC(s[i++]);
			switch (c) {
			case 'B': noDraw = true; break;
			case 'N': noMove = true; break;
			case 'C': this.gFore = this.gColor(num(15)); break;
			case 'S': this.drawScale = num(4); break;
			case 'A': num(0); break;
			case 'X': {
				const [r, j] = this.subRef(s, i);
				i = j;
				if (r && r.t === '$') this.drawStr(r.get() as string, depth + 1);
				break;
			}
			}
			if (!dirs[c] && c !== 'M') continue;
			let x, y;
			if (c === 'M') {
				while (s[i] === ' ') i++;
				const rel = s[i] === '+' || s[i] === '-';
				x = num(rel ? 0 : this.glx);
				if (rel) x = this.glx + scaled(x);
				if (s[i] === ',') i++;
				y = num(rel ? 0 : this.gly);
				if (rel) y = this.gly + scaled(y);
			} else {
				const n = scaled(num(1));
				x = this.glx + dirs[c][0] * n;
				y = this.gly + dirs[c][1] * n;
			}
			x = clip(x);
			y = clip(y);
			if (!noDraw) {
				this.line(this.sx(this.glx), this.sy(this.gly), this.sx(x), this.sy(y), this.gFore);
			}
			if (!noMove) {
				this.glx = x;
				this.gly = y;
			}
			noDraw = noMove = false;
		}
	}

	/** GET et PUT graphiques, au format du GW-BASIC. */
	doGraphGetPut(isPut: boolean) {
		this.needGraph();
		let [x1, y1] = this.parseXY();
		let x2 = 0, y2 = 0;
		if (!isPut) {
			this.expect('-');
			[x2, y2] = this.parseXY();
		}
		this.expect(',');
		const [a, o] = this.arrRef();
		let act = kXOR;
		if (isPut && this.accept(',')) {
			act = this.peekTok();
			if ([kPSET, kPRESET, kAND, kOR, kXOR].includes(act)) this.skipTok();
			else this.synErr();
		}
		if (a.type === '$') this.err(13);
		const b = this.gMode === 1 ? 2 : (this.gMode === 2 ? 1 : 4);
		const size = a.count * PACK[a.type][2];
		let w, h;
		if (isPut) {
			if (o + 4 > size) this.err(5);
			w = Math.trunc(this.getInt(a, o) / b);
			h = this.getInt(a, o + 2);
			x2 = x1 + w - 1;
			y2 = y1 + h - 1;
		} else {
			if (x1 > x2) [x1, x2] = [x2, x1];
			if (y1 > y2) [y1, y2] = [y2, y1];
			w = x2 - x1 + 1;
			h = y2 - y1 + 1;
		}
		const rb = Math.trunc((w * b + 7) / 8);
		if (w < 1 || h < 1 || 4 + rb * h > size - o || x1 < 0 || y1 < 0 || x2 >= this.gw || y2 >= this.gh) {
			this.err(5);
		}
		if (!isPut) {
			[w * b, h].forEach((v, i) => {
				this.setByte(a, o + 2 * i, v & 255);
				this.setByte(a, o + 2 * i + 1, v >> 8);
			});
			for (let i = 0; i < rb * h; i++) this.setByte(a, o + 4 + i, 0);
		}
		const mask = (1 << b) - 1;
		for (let y = 0; y < h; y++) {
			for (let x = 0; x < w; x++) {
				const q = o + 4 + y * rb + Math.trunc(x * b / 8);
				const e = 8 - b - (x * b) % 8;
				let c = this.logColor(this.getPixel(this.sx(x1 + x), this.sy(y1 + y)));
				if (isPut) {
					const v = (this.getByte(a, q) >> e) & mask;
					if (act === kPSET) c = v;
					else if (act === kPRESET) c = ~v & mask;
					else if (act === kAND) c &= v;
					else if (act === kOR) c |= v;
					else c ^= v;
					this.putPixel(this.sx(x1 + x), this.sy(y1 + y), this.gColor(c));
				} else this.setByte(a, q, this.getByte(a, q) | ((c & mask) << e));
			}
		}
	}

	/** VIEW [[SCREEN](x1,y1)-(x2,y2)[,[couleur][,bordure]]] et VIEW PRINT. */
	doView() {
		if (this.acceptTok(kPRINT)) {
			let t = 1, b = 24;
			if (!this.endOfStmt()) {
				t = this.evalI();
				this.expectTok(kTO);
				b = this.evalI();
			}
			if (t < 1 || b > 24 || t > b) this.err(5);
			this.vTop = t;
			this.vBot = b;
			if (!this.inGraph) {
				this.ansi(t + ';' + b + 'r');
				this.ansi(t + ';1H');
				this.row = t;
				this.col = 0;
			}
			return;
		}
		this.needGraph();
		this.viewOn = false;
		this.vox = this.voy = 0;
		if (this.endOfStmt()) return;
		const screen = this.acceptTok(kSCREEN);
		let [x1, y1] = this.pair().map(v => this.cint(v));
		this.expect('-');
		let [x2, y2] = this.pair().map(v => this.cint(v));
		let f = -1, b = -1;
		if (this.accept(',')) {
			if (this.hasArg()) f = this.evalI();
			if (this.accept(',')) b = this.evalI();
		}
		if (x1 > x2) [x1, x2] = [x2, x1];
		if (y1 > y2) [y1, y2] = [y2, y1];
		if (x1 < 0 || y1 < 0 || x2 >= this.gw || y2 >= this.gh) this.err(5);
		if (b >= 0) this.rectangle(x1 - 1, y1 - 1, x2 + 1, y2 + 1, this.gColor(b));
		this.viewOn = true;
		this.vx1 = x1;
		this.vy1 = y1;
		this.vx2 = x2;
		this.vy2 = y2;
		if (f >= 0) this.bar(0, 0, x2 - x1, y2 - y1, this.gColor(f));
		if (screen) {
			this.vox = x1;
			this.voy = y1;
		}
		this.glx = this.vox + Math.trunc((x2 - x1) / 2);
		this.gly = this.voy + Math.trunc((y2 - y1) / 2);
	}

	/** WINDOW [[SCREEN](x1,y1)-(x2,y2)] */
	doWindow() {
		this.needGraph();
		this.winOn = false;
		if (this.endOfStmt()) return;
		this.winScr = this.acceptTok(kSCREEN);
		const [x1, y1] = this.pair();
		this.expect('-');
		const [x2, y2] = this.pair();
		if (x1 === x2 || y1 === y2) this.err(5);
		this.wx1 = Math.min(x1, x2);
		this.wx2 = Math.max(x1, x2);
		this.wy1 = Math.min(y1, y2);
		this.wy2 = Math.max(y1, y2);
		this.winOn = true;
	}

	// ----- COMMON et CHAIN ---------------------------------------------------------

	doCommon() {
		do {
			if (!isAlpha(this.nextCh())) this.synErr();
			let k = this.readName();
			if (this.accept('(')) {
				this.expect(')');
				k += '()';
			}
			if (this.commonStr.length + k.length < 254) this.commonStr += k + ',';
		} while (this.accept(','));
	}

	keepCommon() {
		this.fields = [];
		for (const k of [...this.vars.d.keys()]) {
			if (!this.commonStr.includes(',' + k + ',')) this.vars.d.delete(k);
		}
		for (const k of [...this.arrays.keys()]) {
			if (!this.commonStr.includes(',' + k + '(),')) this.arrays.delete(k);
		}
	}

	doChain() {
		const merge = this.acceptTok(kMERGE);
		const name = this.evalS();
		let l = 0, i = -1;
		let all = false, del = false;
		let a = 0, b = 0;
		if (this.accept(',')) {
			if (this.isDigit()) {
				l = this.parseLineNum();
				i = 0;
			}
			if (this.accept(',')) {
				if (this.peekTok() !== kDELETE && this.nextCh() !== ',') all = this.readWord() === 'ALL';
				if (this.accept(',') || this.peekTok() === kDELETE) {
					this.expectTok(kDELETE);
					[a, b] = this.parseRange();
					del = true;
				}
			}
		}
		if (del) {
			this.deleteRange(a, b);
			i = l !== 0 ? 0 : -1;
		}
		if (!(all || merge)) this.keepCommon();
		this.commonStr = ',';
		this.loadProgram(name, merge);
		this.fns = new Map();
		this.resetRun();
		if (!this.prog.length) this.stopExec = true;
		else if (i >= 0) this.jumpTo(l);
		else this.gotoIdx(1);
	}

	helpCommand() {
		for (const w of KW) {
			if (w === '') continue;
			if (this.outCol() + 10 > this.scrW) this.outLn();
			this.outS(w.padEnd(10));
		}
		this.outLn();
	}

	// ----- Exécution d'une instruction ---------------------------------------------

	execStatement() {
		const c = this.nextCh();
		if (c === '\0' || c === ':') return;
		if (c === "'") {
			this.currPos = this.currLine.length;
			return;
		}
		if (isAlpha(c)) {
			this.doLet();
			return;
		}
		const t = this.tokAt(this.currPos);
		if (t === 0) this.synErr();
		this.skipTok();
		switch (t) {
		case kEND:
			this.closeAll();
			this.inHandler = false;
			if (this.currLinePtr > 0) {
				this.contOk = true;
				this.contPtr = this.currLinePtr;
				this.contPos = this.currPos;
				this.contJump = false;
			}
			this.stopExec = true;
			break;
		case kFOR: this.doFor(); break;
		case kNEXT: this.doNext(); break;
		case kDATA: this.skipData(); break;
		case kINPUT: this.doInput(false); break;
		case kDIM: this.doDim(); break;
		case kREAD: this.doRead(); break;
		case kLET: this.doLet(); break;
		case kGOTO: this.jumpTo(this.parseLineNum()); break;
		case kRUN: {
			let i = -1;
			if (this.nextCh() === '"') {
				const name = this.evalS();
				if (this.accept(',')) this.readWord();
				this.loadProgram(name, false);
			} else if (this.isDigit()) i = this.parseLineNum();
			this.clearAll();
			if (!this.prog.length) this.stopExec = true;
			else if (i >= 0) this.jumpTo(i);
			else this.gotoIdx(1);
			break;
		}
		case kIF: this.doIf(); break;
		case kRESTORE: this.doRestore(); break;
		case kGOSUB: this.pushGosub(this.parseLineNum()); break;
		case kRETURN: this.doReturn(); break;
		case kREM: case kELSE: this.currPos = this.currLine.length; break;
		case kSTOP:
			this.doBreak(this.currPos);
			this.contJump = false;
			break;
		case kPRINT: this.doPrint(0); break;
		case kLIST: this.doList(0); break;
		case kNEW:
			this.prog = [];
			this.clearAll();
			this.stopExec = true;
			break;
		case kON: this.doOn(); break;
		case kMOTOR: case kLOCK: case kUNLOCK: case kLCOPY: case kPCOPY: this.skipStmt(); break;
		case kDEF: this.doDef(); break;
		case kPOKE: case kOUT: {
			const x = this.evalN();
			this.expect(',');
			const i = this.evalB();
			if (t === kPOKE) this.pokeB(word(x), i);
			break;
		}
		case kCONT:
			if (!this.contOk) this.err(17);
			this.loadLine(this.contPtr);
			this.currPos = this.contPos;
			this.jumped = this.contJump;
			this.contOk = false;
			break;
		case kLPRINT: this.doPrint(-1); break;
		case kLLIST: this.doList(-1); break;
		case kWIDTH: this.doWidth(); break;
		case kTRON: this.tron = true; break;
		case kTROFF: this.tron = false; break;
		case kSWAP: this.doSwap(); break;
		case kERASE: this.doErase(); break;
		case kEDIT: {
			const n = this.parseLineNum();
			const [found, i] = this.findLine(n);
			if (!found) this.err(8);
			this.editBuf = n + ' ' + detok(this.prog[i - 1][1]);
			this.isEdit = true;
			this.stopExec = true;
			break;
		}
		case kERROR: {
			const i = this.evalI();
			if (i < 1 || i > 255) this.err(5);
			this.err(i);
			break;
		}
		case kRESUME:
			if (!this.inHandler) this.err(20);
			this.inHandler = false;
			if (this.acceptTok(kNEXT)) {
				this.loadLine(this.resPtr);
				this.currPos = this.resPos;
				this.skipStmt();
			} else {
				let i = 0;
				if (this.isDigit()) i = this.parseLineNum();
				if (i !== 0) this.jumpTo(i);
				else {
					this.loadLine(this.resPtr);
					this.currPos = this.resPos;
					this.jumped = true;
				}
			}
			break;
		case kDELETE: this.doDelete(); break;
		case kAUTO:
			this.autoLine = this.autoStep = 10;
			if (this.isDigit()) this.autoLine = this.parseLineNum();
			if (this.accept(',') && this.isDigit()) this.autoStep = this.parseLineNum();
			this.isAuto = true;
			this.stopExec = true;
			break;
		case kRENUM: this.doRenum(); break;
		case 44: case 45: case 46: case 47: this.doDefType(t); break;
		case kLINE:
			if (this.acceptTok(kINPUT)) this.doInput(true);
			else this.doLine();
			break;
		case kWHILE: this.doWhile(); break;
		case kWEND: this.doWend(); break;
		case kWRITE: this.doWrite(); break;
		case kOPTION: this.doOption(); break;
		case kRANDOMIZE: this.doRandomize(); break;
		case kOPEN: this.doOpen(); break;
		case kCLOSE: this.doClose(); break;
		case kLOAD: {
			const name = this.evalS();
			const run = this.accept(',') && this.readWord() === 'R';
			if (!run) this.closeAll();
			this.loadProgram(name, false);
			this.clearVars();
			this.resetRun();
			this.onErrLine = 0;
			this.contOk = false;
			if (run && this.prog.length) this.gotoIdx(1);
			else this.stopExec = true;
			break;
		}
		case kMERGE:
			this.loadProgram(this.evalS(), true);
			this.stopExec = true;
			break;
		case kSAVE: this.doSave(); break;
		case kCOLOR: this.doColor(); break;
		case kCLS: this.doCls(); break;
		case kSOUND: this.doSound(); break;
		case kBEEP:
			if (this.ttyOut) emit('\x07');
			this.delay(250);
			break;
		case kPSET: case kPRESET: this.doPset(t === kPSET); break;
		case kSCREEN: this.doScreen(); break;
		case kKEY: this.doKey(); break;
		case kLOCATE: this.doLocate(); break;
		case kHELP: this.helpCommand(); break;
		case kSLEEP: {
			let x = 1;
			if (!this.endOfStmt()) x = this.evalN();
			this.renderGraph();
			if (x > 0) {
				const end = Date.now() + Math.min(x, 3600) * 1000;
				while (!this.breakFlag && Date.now() < end) {
					sleepMs(Math.min(50, end - Date.now()));
					this.pollKey();
				}
			}
			break;
		}
		case kMID: this.doMidStmt(); break;
		case kFILES: case kCAT: this.doFiles(); break;
		case kSYSTEM:
			this.terminated = true;
			this.stopExec = true;
			break;
		case kNAME: this.doName(); break;
		case kKILL: this.doKill(); break;
		case kRESET: this.closeAll(); break;
		case kCHAIN: this.doChain(); break;
		case kCOMMON: this.doCommon(); break;
		case kCLEAR: case kCLR:
			this.skipStmt();
			this.clearAll();
			break;
		case kFIELD: this.doField(); break;
		case kGET: case kPUT:
			if (this.nextCh() === '(' || this.peekTok() === kSTEP) this.doGraphGetPut(t === kPUT);
			else this.doFileGetPut(t === kPUT);
			break;
		case kLSET: case kRSET: this.doLRSet(t === kRSET); break;
		case kBLOAD: case kBSAVE: this.doBSaveLoad(t === kBLOAD); break;
		case kCALL: case kCALLS: this.doCall(); break;
		case kPALETTE: this.doPalette(); break;
		case kWAIT: this.doWait(); break;
		case kVIEW: this.doView(); break;
		case kWINDOW: this.doWindow(); break;
		case kTIMER: case kCOM: case kPEN: case kSTRIG:
			if (t === kSTRIG && this.nextCh() !== '(') {
				if (!(this.acceptTok(kON) || this.acceptTok(kOFF))) this.synErr();
			} else this.doEvSet(this.evParse(t, false));
			break;
		case kENVIRON: {
			const s = this.evalS();
			const i = s.indexOf('=');
			if (i < 1 || this.env.size >= 64) this.err(5);
			this.env.set(upper(s.substr(0, i)), s.substr(i + 1));
			break;
		}
		case kIOCTL:
			this.accept('#');
			this.checkFile(this.evalI(), ' ');
			this.expect(',');
			this.evalS();
			this.err(5);
			break;
		case kDATE: case kTIME: this.doSetDateTime(t); break;
		case kPAINT: this.doPaint(); break;
		case kCIRCLE: this.doCircle(); break;
		case kDRAW:
			this.needGraph();
			this.drawStr(this.evalS(), 0);
			break;
		case kPLAY:
			if ([kON, kOFF, kSTOP].includes(this.peekTok())) this.doEvSet(25);
			else this.playStr(this.evalS(), 0);
			break;
		case kCHDIR: case kMKDIR: case kRMDIR: this.doDir(t); break;
		case kSHELL: this.doShell(); break;
		default:
			// Mot réservé connu mais mal placé, ou instruction non disponible
			this.err(KW[t] ? 2 : 73);
		}
	}

	/** Interception par ON ERROR, sinon affichage. Retourne vrai pour continuer. */
	handleError(e: number): boolean {
		let l;
		if (this.forceLine >= 0) l = this.forceLine;
		else if (this.stmtPtr > 0 && this.prog[this.stmtPtr - 1]) l = this.prog[this.stmtPtr - 1][0];
		else l = 65535;
		this.forceLine = -1;
		this.errNum = e;
		this.errLin = l;
		this.evDepth = 0;
		if (this.onErrLine !== 0 && !this.inHandler) {
			this.inHandler = true;
			this.resPtr = this.stmtPtr;
			this.resPos = this.stmtPos;
			try {
				this.jumpTo(this.onErrLine);
				return true;
			} catch (x) {
				if (!(x instanceof GwError)) throw x;
				e = x.code;
			}
		}
		this.inHandler = false;
		this.screenMsg(this.errText(e) + (l !== 65535 ? MSG_AT_LINE + l : ''));
		if (e === 2 && l !== 65535) {
			const [found, i] = this.findLine(l);
			if (found) {
				this.editBuf = l + ' ' + detok(this.prog[i - 1][1]);
				this.isEdit = true;
			}
		}
		this.contOk = false;
		return false;
	}

	// ----- Boucle d'exécution ------------------------------------------------------

	execute() {
		this.stopExec = false;
		this.breakFlag = false;
		for (;;) {
			try {
				if ((++this.pollCnt & 15) === 0) {
					const now = Date.now();
					if (now - this.lastPoll >= 10) this.pollKey();
					if (this.currLinePtr > 0) this.fireEvent();
					if (this.inGraph && this.gDirty && now - this.gLast > 250) this.renderGraph();
				}
				if (this.breakFlag) {
					this.breakFlag = false;
					this.doBreak(this.currPos);
					return;
				}
				this.stmtPtr = this.currLinePtr;
				this.stmtPos = this.currPos;
				this.evDepth = 0;
				this.outF = 0;
				this.jumped = false;
				this.execStatement();
				if (this.stopExec) return;
				if (!this.jumped) {
					const c = this.nextCh();
					if (c === ':') this.currPos++;
					else if (c === "'" || this.tokAt(this.currPos) === kELSE) this.currPos = this.currLine.length;
					else if (c !== '\0') this.synErr();
				}
				if (this.nextCh() === '\0') {
					if (this.currLinePtr === 0) return;
					if (this.currLinePtr >= this.prog.length) {
						if (this.inHandler) this.err(19);
						this.closeAll();
						return;
					}
					this.gotoIdx(this.currLinePtr + 1);
				}
			} catch (e) {
				if (!(e instanceof GwError)) throw e;
				if (this.handleError(e.code)) continue;
				return;
			}
		}
	}

	/** Traitement d'une ligne tapée au clavier. */
	processLine(s: string) {
		s = lt(s);
		if (s === '') {
			this.showOk = false;
			return;
		}
		if (isDigitC(s[0])) {
			this.showOk = false;
			const digits = (/^\d+/).exec(s)![0];
			const n = parseInt(digits.substr(0, 7), 10);
			let p = digits.length;
			if (n > 65529) {
				this.screenMsg(this.errText(2));
				this.showOk = true;
				return;
			}
			if (this.isAuto) {
				if (s[p] === '*') s = s.substr(0, p) + s.substr(p + 1);
				this.autoLine = n + this.autoStep;
			}
			s = lt(s.substr(p));
			if (s === '' && !this.findLine(n)[0]) {
				this.screenMsg(this.errText(8));
				this.showOk = true;
				return;
			}
			try {
				this.storeLine(n, crunch(s));
			} catch (e) {
				if (!(e instanceof GwError)) throw e;
				this.screenMsg(this.errText(e.code));
			}
			this.clearAll();
		} else {
			this.directLine = crunch(s);
			this.loadLine(0);
			this.currPos = 0;
			this.execute();
			this.renderGraph();
			if (this.graphText() && this.gCol > 0) this.grNewLine();
		}
	}

	run(file: string) {
		this.kbd.setRaw(true);
		// Comme sous DOS : 24 lignes de travail et les touches de fonction sur la 25e
		if (this.ttyOut) {
			emit('\x1B[2J\x1B[1;24r');
			this.keyFunction = true;
			this.showFunctionKey();
			emit('\x1B[1;1H');
		}
		try {
			this.write('GW-BASIC Clone ' + VERSION);
			this.newLine();
			this.write('Licence libre et open source MIT 2021, 2022, 2024, 2026');
			this.newLine();
			if (file !== '') {
				this.fileName = file;
				this.processLine('RUN "' + file + '"');
			}
			while (!this.terminated) {
				if (this.showOk) {
					this.renderGraph();
					if (!this.graphText() && this.col > 0) this.newLine();
					this.outF = 0;
					this.outS('Ok');
					this.outLn();
				}
				this.showOk = true;
				let initial = '';
				if (this.isEdit) {
					initial = this.editBuf;
					this.isEdit = false;
					// Sans éditeur : la ligne est affichée, puis retapée au complet
					if (!this.kbd.interactive) {
						this.write(initial);
						this.newLine();
						initial = '';
					}
				} else if (this.isAuto) {
					initial = this.autoLine + (this.findLine(this.autoLine)[0] ? '*' : ' ');
				}
				const prefix = this.isAuto ? initial : '';
				const line = this.editLine(initial);
				if (line === null) {
					this.newLine();
					this.isAuto = false;
					this.showOk = false;
					continue;
				}
				// Une ligne vide termine la numérotation automatique
				if (prefix !== '' && line === prefix) {
					this.isAuto = false;
					continue;
				}
				this.processLine(line);
			}
		} catch (e) {
			if (!(e instanceof GwExit)) throw e; // GwExit : fin de l'entrée
		} finally {
			this.closeAll();
			this.renderGraph();
			if (this.ttyOut) emit('\x1B[0m\x1B[r\x1B[2J\x1B[H');
			this.restoreTerminal();
		}
	}
}

function main(args: string[]) {
	const premier = args[0] || '';
	if (premier === '/?' || premier === '--help' || premier === '-h') {
		emit("GWBASIC : Cette commande permet de lancer l'interpréteur de GWBASIC.\n\n" +
			'Syntaxe : GWBASIC [fichier]\n\n' +
			" fichier   Ce paramètre permet d'indiquer le nom du fichier BASIC.\n");
		return;
	}
	if (premier === '--version') {
		emit('GWBASIC ' + VERSION + ' - Clone TypeScript de corail, MS-DOS-0, GWBASIC-0\n' +
			'Licence MIT\n\nÉcrit par Sylvain Maltais\n');
		return;
	}
	new GwBasic().run(args.length ? U(args[args.length - 1]) : '');
	process.exit(0);
}

main(process.argv.slice(2));
