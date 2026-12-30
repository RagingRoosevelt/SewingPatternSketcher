import assert from 'node:assert/strict';
import { createCipheriv, createHash } from 'node:crypto';
import { describe, it } from 'node:test';
import { md5, PdfOpenError, rc4 } from '../src/model/io/pdfDecrypt';
import { readVectorPages } from '../src/model/io/pdfVectors';

// Encrypted test PDFs are built here with Node's own crypto, apart from the module's.
const ascii = (s: string) => Buffer.from(s, 'latin1');
const cat = (...parts: Uint8Array[]) => Buffer.concat(parts);
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');
const nodeMd5 = (b: Uint8Array) => createHash('md5').update(b).digest();
const PAD = Buffer.from('28bf4e5e4e758a4164004e56fffa01082e2e00b6d0683e802f0ca9fe6453697a', 'hex');
const padded = (password: string) => cat(ascii(password), PAD).subarray(0, 32);
const id = Buffer.from('00112233445566778899aabbccddeeff', 'hex');

/** A PDF of numbered objects and a trailer, with a cross-reference table. */
function assemble(objects: [number, Uint8Array][], trailer: string): Uint8Array {
	const parts: Uint8Array[] = [ascii('%PDF-1.7\n')];
	let at = parts[0].length;
	const offsets = new Map<number, number>();
	for (const [n, body] of objects) {
		offsets.set(n, at);
		const chunk = cat(ascii(`${n} 0 obj\n`), body, ascii('\nendobj\n'));
		parts.push(chunk);
		at += chunk.length;
	}
	const size = Math.max(...offsets.keys()) + 1;
	let xref = `xref\n0 ${size}\n0000000000 65535 f \n`;
	for (let n = 1; n < size; n++)
		xref += `${String(offsets.get(n) ?? 0).padStart(10, '0')} 00000 ${offsets.has(n) ? 'n' : 'f'} \n`;
	parts.push(ascii(`${xref}trailer\n<< /Size ${size} ${trailer} >>\nstartxref\n${at}\n%%EOF\n`));
	return cat(...parts);
}
const stream = (dict: string, data: Uint8Array) =>
	cat(ascii(`<< ${dict} /Length ${data.length} >>\nstream\n`), data, ascii('\nendstream'));

describe('PDF ciphers', () => {
	it('computes MD5 and RC4 test vectors', () => {
		for (const s of ['', 'abc', 'a'.repeat(200)]) assert.equal(hex(md5(ascii(s))), hex(nodeMd5(ascii(s))));
		assert.equal(hex(rc4(ascii('Key'), ascii('Plaintext'))), 'bbf316e8d940af0ad3');
	});
});

describe('encrypted pattern PDFs', () => {
	// RC4, 128-bit, revision 3: the standard security handler's Algorithms 2, 3 and 5.
	const P = -1340;
	const rc4File = (userPassword: string) => {
		let h = nodeMd5(padded('owner'));
		for (let i = 0; i < 50; i++) h = nodeMd5(h.subarray(0, 16));
		const ownerKey = h.subarray(0, 16);
		let o = rc4(ownerKey, padded(userPassword));
		for (let i = 1; i <= 19; i++)
			o = rc4(
				ownerKey.map(b => b ^ i),
				o
			);
		const p = Buffer.alloc(4);
		p.writeInt32LE(P);
		let k = nodeMd5(cat(padded(userPassword), o, p, id));
		for (let i = 0; i < 50; i++) k = nodeMd5(k.subarray(0, 16));
		const key = k.subarray(0, 16);
		let u = rc4(key, nodeMd5(cat(PAD, id)));
		for (let i = 1; i <= 19; i++)
			u = rc4(
				key.map(b => b ^ i),
				u
			);
		const objectKey = (n: number) => nodeMd5(cat(key, Buffer.from([n, 0, 0, 0, 0]))).subarray(0, 16);
		const content = ascii('/OC /L1 BDC 0 0 1 RG 2 w 10 10 m 100 150 l S EMC');
		return assemble(
			[
				[1, ascii('<< /Type /Catalog /Pages 2 0 R >>')],
				[2, ascii('<< /Type /Pages /Kids [3 0 R] /Count 1 >>')],
				[
					3,
					ascii(
						'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R /Resources << /Properties << /L1 5 0 R >> >> >>'
					),
				],
				[4, stream('', rc4(objectKey(4), content))],
				[5, ascii(`<< /Type /OCG /Name <${hex(rc4(objectKey(5), ascii('Size M')))}> >>`)],
				[
					6,
					ascii(
						`<< /Filter /Standard /V 2 /R 3 /Length 128 /P ${P} /O <${hex(o)}> /U <${hex(cat(u, Buffer.alloc(16)))}> >>`
					),
				],
			],
			`/Root 1 0 R /Encrypt 6 0 R /ID [<${hex(id)}> <${hex(id)}>]`
		);
	};

	// AES-256, revision 6 (Algorithm 2.B), with the catalog inside an encrypted object stream.
	const sha = (algorithm: string, data: Uint8Array) => createHash(algorithm).update(data).digest();
	const hash2B = (password: Buffer, salt: Buffer) => {
		let k = sha('sha256', cat(password, salt));
		let e = Buffer.alloc(0);
		for (let i = 0; i < 64 || e[e.length - 1] > i - 32; i++) {
			const cipher = createCipheriv('aes-128-cbc', k.subarray(0, 16), k.subarray(16, 32)).setAutoPadding(false);
			e = cat(cipher.update(cat(...Array(64).fill(cat(password, k)))), cipher.final());
			k = sha(['sha256', 'sha384', 'sha512'][e.subarray(0, 16).reduce((a, b) => a + b, 0) % 3], e);
		}
		return k.subarray(0, 32);
	};
	const aesFile = (userPassword: string) => {
		const key = Buffer.from(Array.from({ length: 32 }, (_, i) => (i * 37 + 11) & 255));
		const [validation, keySalt] = [Buffer.from('0102030405060708', 'hex'), Buffer.from('1112131415161718', 'hex')];
		const password = Buffer.from(userPassword, 'utf8');
		const u = cat(hash2B(password, validation), validation, keySalt);
		const wrap = createCipheriv('aes-256-cbc', hash2B(password, keySalt), Buffer.alloc(16)).setAutoPadding(false);
		const ue = cat(wrap.update(key), wrap.final());
		const aes = (data: Uint8Array) => {
			const iv = Buffer.alloc(16, 9);
			const cipher = createCipheriv('aes-256-cbc', key, iv);
			return cat(iv, cipher.update(data), cipher.final());
		};
		// Objects in an object stream are not encrypted one by one: the stream is.
		const held = [
			[2, '<< /Type /Catalog /Pages 3 0 R >>'],
			[3, '<< /Type /Pages /Kids [4 0 R] /Count 1 >>'],
			[5, '<< /Type /OCG /Name (Size S) >>'],
		] as const;
		let offset = 0;
		const header = held.map(([n, body]) => `${n} ${((offset += body.length + 1)) - body.length - 1}`).join(' ');
		const objStm = ascii(`${header}\n${held.map(([, body]) => body).join('\n')}`);
		const content = ascii('/OC /L1 BDC 1 0 0 RG 0 0 m 50 50 l S EMC /OC /L2 BDC 0 1 0 RG 0 50 m 50 0 l S EMC');
		const cf = '/CF << /StdCF << /AuthEvent /DocOpen /CFM /AESV3 /Length 32 >> >> /StmF /StdCF /StrF /StdCF';
		return assemble(
			[
				[1, stream(`/Type /ObjStm /N 3 /First ${header.length + 1}`, aes(objStm))],
				[
					4,
					ascii(
						'<< /Type /Page /Parent 3 0 R /MediaBox [0 0 200 200] /Contents 6 0 R /Resources << /Properties << /L1 5 0 R /L2 8 0 R >> >> >>'
					),
				],
				[6, stream('', aes(content))],
				[
					7,
					ascii(
						`<< /Filter /Standard /V 5 /R 6 /Length 256 ${cf} /O <${hex(Buffer.alloc(48))}> /U <${hex(u)}> /OE <${hex(Buffer.alloc(32))}> /UE <${hex(ue)}> /P -1052 /Perms <${hex(Buffer.alloc(16))}> >>`
					),
				],
				[8, ascii(`<< /Type /OCG /Name <${hex(aes(ascii('Size L')))}> >>`)],
			],
			`/Root 2 0 R /Encrypt 7 0 R /ID [<${hex(id)}> <${hex(id)}>]`
		);
	};

	it('reads a PDF encrypted with RC4 that opens without a password', async () => {
		const [page] = await readVectorPages(rc4File(''));
		assert.deepEqual(page.layers, ['Size M']);
		assert.equal(page.paths.length, 1);
		assert.equal(page.paths[0].layer, 'Size M');
		assert.equal(page.paths[0].stroke, 'rgb(0,0,255)');
	});

	it('reads a PDF encrypted with AES-256 whose catalog is in an encrypted object stream', async () => {
		const [page] = await readVectorPages(aesFile(''));
		assert.deepEqual(page.layers, ['Size S', 'Size L']);
		assert.deepEqual(
			page.paths.map(p => [p.layer, p.stroke]),
			[
				['Size S', 'rgb(255,0,0)'],
				['Size L', 'rgb(0,255,0)'],
			]
		);
	});

	it('says when a PDF needs a password, or cannot be read', async () => {
		for (const file of [rc4File('secret'), aesFile('secret')])
			await assert.rejects(
				readVectorPages(file),
				(e: unknown) => e instanceof PdfOpenError && /needs a password/.test(e.message)
			);
		const other = assemble(
			[
				[1, ascii('<< /Type /Catalog /Pages 2 0 R >>')],
				[2, ascii('<< /Type /Pages /Kids [] /Count 0 >>')],
				[3, ascii('<< /Filter /Adobe.PubSec /V 4 /R 4 >>')],
			],
			`/Root 1 0 R /Encrypt 3 0 R /ID [<${hex(id)}> <${hex(id)}>]`
		);
		await assert.rejects(
			readVectorPages(other),
			(e: unknown) => e instanceof PdfOpenError && /not supported/.test(e.message)
		);
		await assert.rejects(
			readVectorPages(ascii('not a PDF at all')),
			(e: unknown) => e instanceof PdfOpenError && /damaged/.test(e.message)
		);
	});
});
