/**
 * Opens a PDF for reading (PCE-13), including one encrypted with the standard security handler
 * and an empty open password: pattern PDFs are often locked against editing or copying but open
 * in any viewer without a password. pdf-lib does not decrypt, so the file is parsed a second time
 * with each object's strings and stream bytes decrypted as it is read, before pdf-lib unpacks the
 * objects an object stream holds. RC4 (40 to 128 bit) and AES (128 and 256 bit) are supported;
 * AES and SHA come from Web Crypto, RC4 and MD5 are below. Nothing is written or sent anywhere.
 */
import {
	PDFArray,
	type PDFContext,
	PDFDict,
	PDFDocument,
	PDFHexString,
	PDFName,
	PDFNumber,
	type PDFObject,
	PDFObjectStreamParser,
	PDFParser,
	PDFRawStream,
	PDFRef,
	PDFString,
	PDFXRefStreamParser,
} from 'pdf-lib';

/** Why a PDF could not be opened, worded for the person importing it. */
export class PdfOpenError extends Error {}

type Cipher = 'rc4' | 'aes128' | 'aes256' | 'none';

interface Decryption {
	key: Uint8Array;
	strings: Cipher;
	streams: Cipher;
	/** Whether the XMP metadata stream is encrypted too. */
	metadata: boolean;
	/** The encryption dictionary itself, which is never encrypted. */
	dictRef?: PDFRef;
}

/** Loads a PDF, decrypting it when it is encrypted but opens without a password. */
export async function loadPdf(bytes: Uint8Array): Promise<PDFDocument> {
	try {
		return await load(bytes);
	} catch (error) {
		if (error instanceof PdfOpenError) throw error;
		const detail = error instanceof Error ? ` (${error.message})` : '';
		throw new PdfOpenError(`it is damaged, or uses PDF features the importer cannot read${detail}.`);
	}
}

async function load(bytes: Uint8Array): Promise<PDFDocument> {
	const probe = await parse(bytes);
	const { Encrypt, ID } = probe.trailerInfo;
	const dict = Encrypt && probe.lookup(Encrypt);
	if (!(dict instanceof PDFDict)) return documentOf(probe);
	const id = ID instanceof PDFArray ? bytesOf(probe.lookup(ID.get(0))) : new Uint8Array();
	const decryption = await decryptionFor(dict, id);
	decryption.dictRef = Encrypt instanceof PDFRef ? Encrypt : undefined;
	return documentOf(await parse(bytes, decryption));
}

/** pdf-lib has no public way to make a document of a context it parsed; PDFDocument.load does this. */
const documentOf = (context: PDFContext): PDFDocument =>
	new (
		PDFDocument as unknown as new (
			c: PDFContext,
			ignoreEncryption: boolean,
			updateMetadata: boolean
		) => PDFDocument
	)(context, true, false);

// ---- The decrypting parse -----------------------------------------------------------------

/** The parts of pdf-lib's parser this module drives; private in its typings. */
interface ParserInternals {
	context: PDFContext;
	shouldWaitForTick: () => boolean;
	parseIndirectObject: () => Promise<PDFRef>;
	parseIndirectObjectHeader: () => PDFRef;
	skipWhitespaceAndComments: () => void;
	parseObject: () => PDFObject;
	matchKeyword: (keyword: number[]) => boolean;
	parseDocument: () => Promise<PDFContext>;
}

const ENDOBJ = [...'endobj'].map(c => c.charCodeAt(0));

/**
 * Parses a PDF as pdf-lib does, decrypting each object as it is read when given a decryption.
 * Without one, an object stream that cannot be unpacked is skipped quietly: an encrypted file's
 * object streams cannot be read before it is decrypted, and only its trailer is wanted then.
 */
async function parse(bytes: Uint8Array, d?: Decryption): Promise<PDFContext> {
	const parser = PDFParser.forBytesWithOptions(bytes) as unknown as ParserInternals;
	// As pdf-lib's own parseIndirectObject, with the object decrypted before it is used.
	parser.parseIndirectObject = async () => {
		const ref = parser.parseIndirectObjectHeader();
		parser.skipWhitespaceAndComments();
		let object = parser.parseObject();
		parser.skipWhitespaceAndComments();
		parser.matchKeyword(ENDOBJ);
		const type = object instanceof PDFRawStream ? object.dict.lookup(PDFName.of('Type')) : undefined;
		// Cross-reference streams and the encryption dictionary are never encrypted.
		if (d && type !== PDFName.of('XRef') && !(d.dictRef && ref.objectNumber === d.dictRef.objectNumber))
			object = await decryptObject(object, ref, d);
		if (object instanceof PDFRawStream && type === PDFName.of('ObjStm')) {
			try {
				await PDFObjectStreamParser.forStream(object, parser.shouldWaitForTick).parseIntoContext();
			} catch (error) {
				if (d) throw error;
			}
		} else if (object instanceof PDFRawStream && type === PDFName.of('XRef'))
			PDFXRefStreamParser.forStream(object).parseIntoContext();
		else parser.context.assign(ref, object);
		return ref;
	};
	return parser.parseDocument();
}

async function decryptObject(object: PDFObject, ref: PDFRef, d: Decryption): Promise<PDFObject> {
	const key = (cipher: Cipher) => objectKey(d.key, ref, cipher);
	const strings = async (o: PDFObject): Promise<PDFObject> => {
		if (o instanceof PDFString || o instanceof PDFHexString)
			return PDFHexString.of(hex(await decrypt(d.strings, key(d.strings), o.asBytes())));
		if (o instanceof PDFArray) for (let i = 0; i < o.size(); i++) o.set(i, await strings(o.get(i)));
		else if (o instanceof PDFDict) for (const [k, v] of o.entries()) o.set(k, await strings(v));
		return o;
	};
	if (!(object instanceof PDFRawStream)) return strings(object);
	await strings(object.dict);
	if (!d.metadata && object.dict.lookup(PDFName.of('Type')) === PDFName.of('Metadata')) return object;
	return PDFRawStream.of(object.dict, await decrypt(d.streams, key(d.streams), object.contents));
}

/** An object's own key: the file key with its number mixed in, except for AES-256. */
function objectKey(fileKey: Uint8Array, ref: PDFRef, cipher: Cipher): Uint8Array {
	if (cipher === 'aes256' || cipher === 'none') return fileKey;
	const n = ref.objectNumber;
	const g = ref.generationNumber;
	const salt = cipher === 'aes128' ? [0x73, 0x41, 0x6c, 0x54] : [];
	const hash = md5(concat(fileKey, new Uint8Array([n, n >> 8, n >> 16, g, g >> 8]), new Uint8Array(salt)));
	return hash.subarray(0, Math.min(fileKey.length + 5, 16));
}

async function decrypt(cipher: Cipher, key: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
	if (cipher === 'none') return data;
	if (cipher === 'rc4') return rc4(key, data);
	// AES: a 16-byte IV, then the data in CBC mode with PKCS#7 padding.
	if (data.length < 32 || data.length % 16) return new Uint8Array();
	return aesDecrypt(key, data.subarray(0, 16), data.subarray(16));
}

// ---- The file key -------------------------------------------------------------------------

const PAD = new Uint8Array([
	0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41, 0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08, 0x2e, 0x2e, 0x00,
	0xb6, 0xd0, 0x68, 0x3e, 0x80, 0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a,
]);

const PASSWORD_NEEDED = 'it needs a password to open. Open it in a PDF viewer, save an unlocked copy, and import that.';

/** The file key for the empty open password, and the ciphers the dictionary names. */
export async function decryptionFor(dict: PDFDict, id: Uint8Array): Promise<Decryption> {
	const name = (k: string) => (dict.lookup(PDFName.of(k)) as PDFName | undefined)?.decodeText();
	const num = (k: string, fallback: number) =>
		(dict.lookup(PDFName.of(k)) as PDFNumber | undefined)?.asNumber?.() ?? fallback;
	const str = (k: string) => bytesOf(dict.lookup(PDFName.of(k)));
	if (name('Filter') !== 'Standard')
		throw new PdfOpenError(`it uses ${name('Filter') ?? 'an unknown'} encryption, which is not supported.`);
	const v = num('V', 0);
	const r = num('R', 2);
	const metadata = dict.lookup(PDFName.of('EncryptMetadata'))?.toString() !== 'false';
	// Crypt filters (V4 and V5) name each kind's cipher; V1 and V2 use RC4 throughout.
	const filter = (k: string): Cipher => {
		if (v < 4) return 'rc4';
		const f = name(k) ?? 'Identity';
		if (f === 'Identity') return 'none';
		const cf = (dict.lookup(PDFName.of('CF')) as PDFDict | undefined)?.lookup(PDFName.of(f)) as PDFDict | undefined;
		const cfm = (cf?.lookup(PDFName.of('CFM')) as PDFName | undefined)?.decodeText();
		return cfm === 'AESV3' ? 'aes256' : cfm === 'AESV2' ? 'aes128' : cfm === 'V2' ? 'rc4' : 'none';
	};
	const ciphers = { strings: filter('StrF'), streams: filter('StmF'), metadata };
	if (r >= 5) {
		// AES-256 (Algorithms 2.A, 11): check the empty password against U, then unwrap UE.
		const u = str('U');
		const hash = (salt: Uint8Array) => (r === 5 ? sha('SHA-256', salt) : hash2B(salt));
		if (!same(await hash(u.subarray(32, 40)), u.subarray(0, 32))) throw new PdfOpenError(PASSWORD_NEEDED);
		const wrapping = await hash(u.subarray(40, 48));
		const key = await aesDecryptBlocks(wrapping, new Uint8Array(16), str('UE').subarray(0, 32));
		return { key, ...ciphers };
	}
	// RC4 or AES-128 (Algorithms 2, 4, 5): MD5 of the padded password, O, P and the file ID.
	const n = v === 1 ? 5 : r >= 3 ? num('Length', 40) / 8 : 5;
	const p = num('P', 0);
	let hash = md5(
		concat(
			PAD,
			str('O').subarray(0, 32),
			new Uint8Array([p, p >> 8, p >> 16, p >> 24]),
			id,
			new Uint8Array(r >= 4 && !metadata ? [0xff, 0xff, 0xff, 0xff] : [])
		)
	);
	if (r >= 3) for (let i = 0; i < 50; i++) hash = md5(hash.subarray(0, n));
	const key = hash.slice(0, n);
	const u = str('U');
	let check: Uint8Array;
	if (r === 2) check = rc4(key, PAD);
	else {
		check = rc4(key, md5(concat(PAD, id)));
		for (let i = 1; i <= 19; i++)
			check = rc4(
				key.map(b => b ^ i),
				check
			);
	}
	if (!same(check.subarray(0, 16), u.subarray(0, 16))) throw new PdfOpenError(PASSWORD_NEEDED);
	return { key, ...ciphers };
}

/** Algorithm 2.B (revision 6) for the empty password: rounds of AES and SHA-2 over the salt. */
async function hash2B(salt: Uint8Array): Promise<Uint8Array> {
	let k = await sha('SHA-256', salt);
	let e: Uint8Array = new Uint8Array();
	for (let i = 0; i < 64 || e[e.length - 1] > i - 32; i++) {
		const k1 = new Uint8Array(64 * k.length);
		for (let j = 0; j < 64; j++) k1.set(k, j * k.length);
		e = await aesEncryptBlocks(k.subarray(0, 16), k.subarray(16, 32), k1);
		const mod = e.subarray(0, 16).reduce((a, b) => a + b, 0) % 3;
		k = await sha((['SHA-256', 'SHA-384', 'SHA-512'] as const)[mod], e);
	}
	return k.subarray(0, 32);
}

// ---- Ciphers ------------------------------------------------------------------------------

const subtle = () => globalThis.crypto.subtle;
/** Web Crypto takes views of plain ArrayBuffers; these bytes never share memory. */
const plain = (b: Uint8Array) => b as Uint8Array<ArrayBuffer>;

async function sha(algorithm: 'SHA-256' | 'SHA-384' | 'SHA-512', data: Uint8Array): Promise<Uint8Array> {
	return new Uint8Array(await subtle().digest(algorithm, plain(data)));
}

const aesKey = (key: Uint8Array, use: 'encrypt' | 'decrypt') =>
	subtle().importKey('raw', plain(key), { name: 'AES-CBC' }, false, [use]);

/** AES-CBC over whole blocks, no padding (Web Crypto pads; its extra block is dropped). */
async function aesEncryptBlocks(key: Uint8Array, iv: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
	const out = await subtle().encrypt({ name: 'AES-CBC', iv: plain(iv) }, await aesKey(key, 'encrypt'), plain(data));
	return new Uint8Array(out, 0, data.length);
}

/**
 * AES-CBC decryption of whole blocks, no padding. Web Crypto only decrypts padded data, so a
 * block that decrypts to a full padding block is added after the last one and comes off again.
 */
async function aesDecryptBlocks(key: Uint8Array, iv: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
	const last = data.length >= 16 ? data.subarray(data.length - 16) : iv;
	const padding = await aesEncryptBlocks(key, last, new Uint8Array(16).fill(16));
	const out = await subtle().decrypt(
		{ name: 'AES-CBC', iv: plain(iv) },
		await aesKey(key, 'decrypt'),
		plain(concat(data, padding))
	);
	return new Uint8Array(out);
}

/** AES-CBC decryption of padded data; badly padded data keeps its bytes rather than failing. */
async function aesDecrypt(key: Uint8Array, iv: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
	try {
		return new Uint8Array(
			await subtle().decrypt({ name: 'AES-CBC', iv: plain(iv) }, await aesKey(key, 'decrypt'), plain(data))
		);
	} catch {
		const plain = await aesDecryptBlocks(key, iv, data);
		const pad = plain[plain.length - 1];
		return pad >= 1 && pad <= 16 ? plain.subarray(0, plain.length - pad) : plain;
	}
}

export function rc4(key: Uint8Array, data: Uint8Array): Uint8Array {
	const s = new Uint8Array(256);
	for (let i = 0; i < 256; i++) s[i] = i;
	for (let i = 0, j = 0; i < 256; i++) {
		j = (j + s[i] + key[i % key.length]) & 255;
		[s[i], s[j]] = [s[j], s[i]];
	}
	const out = new Uint8Array(data.length);
	for (let k = 0, i = 0, j = 0; k < data.length; k++) {
		i = (i + 1) & 255;
		j = (j + s[i]) & 255;
		[s[i], s[j]] = [s[j], s[i]];
		out[k] = data[k] ^ s[(s[i] + s[j]) & 255];
	}
	return out;
}

const MD5_S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
const MD5_K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) >>> 0);

export function md5(data: Uint8Array): Uint8Array {
	const blocks = Math.ceil((data.length + 9) / 64);
	const m = new Uint8Array(blocks * 64);
	m.set(data);
	m[data.length] = 0x80;
	const view = new DataView(m.buffer);
	view.setUint32(m.length - 8, (data.length * 8) >>> 0, true);
	view.setUint32(m.length - 4, Math.floor(data.length / 2 ** 29), true);
	let [a0, b0, c0, d0] = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476];
	for (let off = 0; off < m.length; off += 64) {
		let [a, b, c, d] = [a0, b0, c0, d0];
		for (let i = 0; i < 64; i++) {
			const round = i >> 4;
			const f =
				round === 0 ? (b & c) | (~b & d) : round === 1 ? (d & b) | (~d & c) : round === 2 ? b ^ c ^ d : c ^ (b | ~d);
			const g = round === 0 ? i : round === 1 ? (5 * i + 1) % 16 : round === 2 ? (3 * i + 5) % 16 : (7 * i) % 16;
			const sum = (a + f + MD5_K[i] + view.getUint32(off + 4 * g, true)) >>> 0;
			const s = MD5_S[round * 4 + (i % 4)];
			[a, d, c] = [d, c, b];
			b = (b + ((sum << s) | (sum >>> (32 - s)))) >>> 0;
		}
		[a0, b0, c0, d0] = [(a0 + a) >>> 0, (b0 + b) >>> 0, (c0 + c) >>> 0, (d0 + d) >>> 0];
	}
	const out = new Uint8Array(16);
	const o = new DataView(out.buffer);
	[a0, b0, c0, d0].forEach((w, i) => o.setUint32(4 * i, w, true));
	return out;
}

// ---- Bytes --------------------------------------------------------------------------------

function bytesOf(o: PDFObject | undefined): Uint8Array {
	return o instanceof PDFString || o instanceof PDFHexString ? o.asBytes() : new Uint8Array();
}

function concat(...parts: Uint8Array[]): Uint8Array {
	const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	let at = 0;
	for (const p of parts) {
		out.set(p, at);
		at += p.length;
	}
	return out;
}

const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);
const hex = (b: Uint8Array) => Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
